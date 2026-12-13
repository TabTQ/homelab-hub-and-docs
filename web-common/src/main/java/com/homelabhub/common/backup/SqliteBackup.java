package com.homelabhub.common.backup;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Online backup of an app's SQLite database, shared by the hub and Docs (suggestion 9).
 *
 * <ul>
 *   <li>{@code VACUUM INTO} makes a consistent copy while the app keeps running; the copy is then opened on its own and must
 *       pass {@code PRAGMA integrity_check}, otherwise it is deleted and the backup fails.</li>
 *   <li>With no extra folders a backup is one file, {@code <prefix>-yyyyMMdd-HHmmss.db}. With extra folders (Docs: the blob
 *       store) it is a directory of that name holding the database file and a copy of each folder. The folders' files are
 *       immutable (content addressed), so they are hard-linked when the backup is on the same file system: an unchanged blob
 *       costs no space however many backups there are. Otherwise they are copied.</li>
 *   <li>The newest {@code keep} backups are kept.</li>
 *   <li>Optionally, an off-box command (for example restic or rclone with an encrypted remote; nothing is bundled) runs
 *       after each successful backup, in the background, one at a time, with the backup's path in {@code BACKUP_PATH}.</li>
 * </ul>
 *
 * <p>Plain JDBC only (java.sql), so this class adds no driver or Spring JDBC to a module that uses it. The target path is
 * built here, never from user input.
 */
public final class SqliteBackup {

    private static final Logger log = LoggerFactory.getLogger(SqliteBackup.class);
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC);
    private static final int OUTPUT_TAIL = 2000;

    /** A folder of immutable files to include, under {@code name} inside each backup. */
    public record Extra(String name, Path source) {
        public Extra {
            if (!name.matches("[a-z][a-z0-9-]{0,30}")) {
                throw new IllegalArgumentException("Extra folder names are short lower-case words");
            }
        }
    }

    /**
     * @param prefix         file name prefix, also the app's name in logs ("hub", "docs")
     * @param databaseFile   the database's file name inside a directory backup and in the data folder ("hub.db")
     * @param dir            where backups are written
     * @param keep           how many to keep (at least 1)
     * @param extras         folders to include (empty: the backup is a single .db file)
     * @param offBoxCommand  run with /bin/sh after each backup, or blank for none
     * @param offBoxTimeout  the command is killed after this long
     */
    public record Settings(String prefix, String databaseFile, Path dir, int keep, List<Extra> extras, String offBoxCommand,
                           Duration offBoxTimeout) {
        public Settings {
            if (!prefix.matches("[a-z][a-z0-9-]{0,30}")) {
                throw new IllegalArgumentException("The prefix is a short lower-case word");
            }
            keep = Math.max(1, keep);
            extras = extras == null ? List.of() : List.copyOf(extras);
            offBoxCommand = offBoxCommand == null ? "" : offBoxCommand.trim();
            offBoxTimeout = offBoxTimeout == null || offBoxTimeout.isNegative() || offBoxTimeout.isZero() ? Duration.ofHours(1) : offBoxTimeout;
        }

        public Settings(String prefix, String databaseFile, Path dir, int keep) {
            this(prefix, databaseFile, dir, keep, List.of(), "", null);
        }
    }

    /** The outcome of the last off-box run: when it finished, its exit code (-1 = timed out or could not start), and output. */
    public record OffBoxResult(Path backup, Instant finishedAt, int exitCode, String outputTail) {
        public boolean ok() {
            return exitCode == 0;
        }
    }

    private final DataSource dataSource;
    private final Clock clock;
    private final Settings settings;
    private final Pattern names;
    private final ReentrantLock offBoxLock = new ReentrantLock();
    private volatile OffBoxResult lastOffBox;

    public SqliteBackup(DataSource dataSource, Clock clock, Settings settings) {
        this.dataSource = dataSource;
        this.clock = clock;
        this.settings = settings;
        this.names = Pattern.compile(Pattern.quote(settings.prefix()) + "-\\d{8}-\\d{6}(-\\d+)?(\\.db)?");
    }

    public Settings settings() {
        return settings;
    }

    /** Makes, checks and prunes one backup; starts the off-box command in the background if one is set. */
    public Path backupNow() throws IOException {
        Path made = backupLocally();
        if (!settings.offBoxCommand().isEmpty()) {
            Thread.ofVirtual().name(settings.prefix() + "-offbox").start(() -> runOffBox(made));
        }
        return made;
    }

    /** One local backup at a time (a lock, not a monitor: callers may be virtual threads, and this does disk I/O). */
    private final java.util.concurrent.locks.ReentrantLock localLock = new java.util.concurrent.locks.ReentrantLock();

    /** The local part of {@link #backupNow()}: no off-box command. */
    public Path backupLocally() throws IOException {
        localLock.lock();
        try {
            return backupLocallyLocked();
        } finally {
            localLock.unlock();
        }
    }

    private Path backupLocallyLocked() throws IOException {
        Path dir = settings.dir();
        Files.createDirectories(dir);
        String base = settings.prefix() + "-" + STAMP.format(clock.instant());
        String name = base;
        for (int n = 1; Files.exists(dir.resolve(name)) || Files.exists(dir.resolve(name + ".db")); n++) {
            name = base + "-" + n; // two backups in one second
        }
        Path made;
        if (settings.extras().isEmpty()) {
            made = dir.resolve(name + ".db");
            vacuumInto(made);
            checkOrDelete(made, made);
        } else {
            Path work = dir.resolve("." + name + ".partial");
            deleteTree(work);
            Files.createDirectories(work);
            Path db = work.resolve(settings.databaseFile());
            try {
                vacuumInto(db);
                checkOrDelete(db, work);
                for (Extra e : settings.extras()) {
                    linkTree(e.source(), work.resolve(e.name()));
                }
                made = dir.resolve(name);
                Files.move(work, made, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException | RuntimeException e) {
                deleteTree(work);
                throw e;
            }
        }
        prune();
        log.info("{} database backed up to {} (integrity check ok)", settings.prefix(), made);
        return made;
    }

    /** Newest first: the backups this instance made (file or directory form), nothing else in the folder. */
    public List<Path> list() throws IOException {
        Path dir = settings.dir();
        if (!Files.isDirectory(dir)) {
            return List.of();
        }
        try (Stream<Path> s = Files.list(dir)) {
            return s.filter(p -> {
                        String n = p.getFileName().toString();
                        if (!names.matcher(n).matches()) {
                            return false;
                        }
                        return n.endsWith(".db") ? Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS) : Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS);
                    })
                    .sorted(Comparator.comparing((Path p) -> p.getFileName().toString().replaceFirst("\\.db$", "")).reversed())
                    .toList();
        }
    }

    public OffBoxResult lastOffBox() {
        return lastOffBox;
    }

    /**
     * Runs the off-box command for {@code backup} now, in this thread, unless one is already running (then returns null).
     * The command gets BACKUP_PATH (the file or directory), BACKUP_NAME and BACKUP_DIR in its environment; nothing is
     * substituted into the command text.
     */
    public OffBoxResult runOffBox(Path backup) {
        if (settings.offBoxCommand().isEmpty()) {
            return null;
        }
        if (!offBoxLock.tryLock()) {
            log.warn("{} off-box copy of {} skipped: the previous one is still running", settings.prefix(), backup.getFileName());
            return null;
        }
        try {
            OffBoxResult r = execute(backup);
            lastOffBox = r;
            if (r.ok()) {
                log.info("{} off-box copy of {} done", settings.prefix(), backup.getFileName());
            } else {
                log.error("{} off-box copy of {} FAILED (exit {}): {}", settings.prefix(), backup.getFileName(), r.exitCode(), r.outputTail());
            }
            return r;
        } finally {
            offBoxLock.unlock();
        }
    }

    private OffBoxResult execute(Path backup) {
        ProcessBuilder pb = new ProcessBuilder("/bin/sh", "-c", settings.offBoxCommand());
        pb.environment().put("BACKUP_PATH", backup.toAbsolutePath().toString());
        pb.environment().put("BACKUP_NAME", backup.getFileName().toString());
        pb.environment().put("BACKUP_DIR", settings.dir().toAbsolutePath().toString());
        pb.redirectErrorStream(true);
        Process p;
        try {
            p = pb.start();
        } catch (IOException e) {
            return new OffBoxResult(backup, clock.instant(), -1, "could not start: " + e.getMessage());
        }
        StringBuilder tail = new StringBuilder();
        Thread reader = Thread.ofVirtual().start(() -> {
            try (InputStream in = p.getInputStream()) {
                byte[] buf = new byte[4096];
                for (int n; (n = in.read(buf)) > 0; ) {
                    synchronized (tail) {
                        tail.append(new String(buf, 0, n, StandardCharsets.UTF_8));
                        if (tail.length() > OUTPUT_TAIL * 2) {
                            tail.delete(0, tail.length() - OUTPUT_TAIL);
                        }
                    }
                }
            } catch (IOException ignored) {
                // the process ended or was killed
            }
        });
        int code;
        try {
            if (p.waitFor(settings.offBoxTimeout().toMillis(), TimeUnit.MILLISECONDS)) {
                code = p.exitValue();
            } else {
                p.descendants().forEach(ProcessHandle::destroyForcibly); // the shell's children hold the output pipe open
                p.destroyForcibly();
                code = -1;
                synchronized (tail) {
                    tail.append("\n[killed after ").append(settings.offBoxTimeout()).append(']');
                }
            }
            reader.join(Duration.ofSeconds(5));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            p.descendants().forEach(ProcessHandle::destroyForcibly);
            p.destroyForcibly();
            code = -1;
        }
        String out;
        synchronized (tail) {
            out = tail.length() > OUTPUT_TAIL ? tail.substring(tail.length() - OUTPUT_TAIL) : tail.toString();
        }
        return new OffBoxResult(backup, clock.instant(), code, out.strip());
    }

    // ---------------------------------------------------------------- checking and restoring

    /** Opens {@code db} on its own (read only) and runs PRAGMA integrity_check. Throws when the answer is not "ok". */
    public static void verify(Path db) throws IOException {
        if (!Files.isRegularFile(db)) {
            throw new IOException(db + " is not a database file");
        }
        Properties p = new Properties();
        p.setProperty("open_mode", "1"); // SQLITE_OPEN_READONLY
        try (Connection c = DriverManager.getConnection("jdbc:sqlite:" + db.toAbsolutePath(), p);
             Statement st = c.createStatement();
             ResultSet rs = st.executeQuery("PRAGMA integrity_check")) {
            List<String> problems = new ArrayList<>();
            while (rs.next()) {
                problems.add(rs.getString(1));
            }
            if (!problems.equals(List.of("ok"))) {
                throw new IOException("Integrity check of " + db.getFileName() + " failed: "
                        + String.join("; ", problems.subList(0, Math.min(5, problems.size()))));
            }
        } catch (SQLException e) {
            throw new IOException("Integrity check of " + db.getFileName() + " failed: " + e.getMessage(), e);
        }
    }

    /**
     * Puts a backup back into {@code dataDir}. The app must be stopped. The backup is checked first; the current database
     * (and its -wal/-shm files) is kept beside it as {@code <file>.before-restore-<stamp>}; the restored copy is checked
     * again. Extra folders in a directory backup are merged into the live folders (files that are missing are copied, none
     * is deleted: they are content addressed, and the app's own clean-up removes what the restored database no longer uses).
     *
     * @return the restored database file
     */
    public static Path restore(Path backup, Path dataDir, String databaseFile, Clock clock) throws IOException {
        Path source = Files.isDirectory(backup) ? backup.resolve(databaseFile) : backup;
        verify(source);
        Files.createDirectories(dataDir);
        Path live = dataDir.resolve(databaseFile);
        String stamp = STAMP.format(clock.instant());
        for (String suffix : List.of("", "-wal", "-shm")) {
            Path f = dataDir.resolve(databaseFile + suffix);
            if (Files.exists(f)) {
                Files.move(f, dataDir.resolve(databaseFile + ".before-restore-" + stamp + suffix));
            }
        }
        Path tmp = dataDir.resolve("." + databaseFile + ".restoring");
        Files.copy(source, tmp, StandardCopyOption.REPLACE_EXISTING);
        Files.move(tmp, live, StandardCopyOption.ATOMIC_MOVE);
        if (Files.isDirectory(backup)) {
            try (Stream<Path> s = Files.list(backup)) {
                for (Path extra : s.filter(Files::isDirectory).toList()) {
                    mergeTree(extra, dataDir.resolve(extra.getFileName().toString()));
                }
            }
        }
        verify(live);
        return live;
    }

    /**
     * {@code restore-backup <backup> <data dir> <database file>}: the command-line form used by scripts/restore-backup.sh
     * (through each app's jar). Returns the exit code.
     */
    public static int restoreCli(String[] args, Clock clock) {
        if (args.length != 4) {
            System.err.println("Usage: restore-backup <backup file or directory> <data dir> <database file name>");
            return 2;
        }
        try {
            Path restored = restore(Path.of(args[1]), Path.of(args[2]), args[3], clock);
            System.out.println("Restored " + args[1] + " to " + restored + " (integrity check ok). The previous database was kept as "
                    + args[3] + ".before-restore-*.");
            return 0;
        } catch (IOException e) {
            System.err.println("Restore failed, nothing was changed unless stated above: " + e.getMessage());
            return 1;
        }
    }

    // ---------------------------------------------------------------- internals

    private void vacuumInto(Path target) throws IOException {
        try (Connection c = dataSource.getConnection(); Statement st = c.createStatement()) {
            st.execute("VACUUM INTO '" + target.toAbsolutePath().toString().replace("'", "''") + "'");
        } catch (SQLException e) {
            throw new IOException("VACUUM INTO failed: " + e.getMessage(), e);
        }
    }

    private static void checkOrDelete(Path db, Path toDelete) throws IOException {
        try {
            verify(db);
        } catch (IOException e) {
            deleteTree(toDelete);
            throw e;
        }
    }

    private void prune() throws IOException {
        List<Path> all = list();
        for (int i = settings.keep(); i < all.size(); i++) {
            deleteTree(all.get(i));
        }
        try (Stream<Path> s = Files.list(settings.dir())) {
            for (Path p : s.filter(p -> p.getFileName().toString().endsWith(".partial")).toList()) {
                deleteTree(p); // left behind by a crash mid-backup
            }
        }
    }

    /** Hard links (or copies) every regular file under {@code from} into {@code to}; hidden temp files are skipped. */
    static void linkTree(Path from, Path to) throws IOException {
        Files.createDirectories(to);
        if (!Files.isDirectory(from)) {
            return;
        }
        try (Stream<Path> s = Files.walk(from)) {
            for (Path f : s.filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)).toList()) {
                if (f.getFileName().toString().startsWith(".")) {
                    continue;
                }
                Path target = to.resolve(from.relativize(f).toString());
                Files.createDirectories(target.getParent());
                try {
                    Files.createLink(target, f);
                } catch (FileAlreadyExistsException e) {
                    // already there
                } catch (IOException | UnsupportedOperationException e) {
                    Files.copy(f, target, StandardCopyOption.COPY_ATTRIBUTES);
                }
            }
        }
    }

    private static void mergeTree(Path from, Path to) throws IOException {
        try (Stream<Path> s = Files.walk(from)) {
            for (Path f : s.filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)).toList()) {
                Path target = to.resolve(from.relativize(f).toString());
                if (!Files.exists(target)) {
                    Files.createDirectories(target.getParent());
                    Files.copy(f, target);
                }
            }
        }
    }

    static void deleteTree(Path p) throws IOException {
        if (!Files.exists(p, LinkOption.NOFOLLOW_LINKS)) {
            return;
        }
        if (!Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS)) {
            Files.deleteIfExists(p);
            return;
        }
        try (Stream<Path> s = Files.walk(p)) {
            s.sorted(Comparator.reverseOrder()).forEach(x -> {
                try {
                    Files.deleteIfExists(x);
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
            });
        } catch (UncheckedIOException e) {
            throw e.getCause();
        }
    }
}
