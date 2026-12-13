package com.homelabhub.common.backup;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

class SqliteBackupTest {

    @TempDir Path dir;
    Path data;
    Path blobs;
    SingleConnectionDataSource ds;
    AtomicLong seconds = new AtomicLong(1_790_000_000L);
    Clock clock = new Clock() {
        @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId z) { return this; }
        @Override public Instant instant() { return Instant.ofEpochSecond(seconds.get()); }
    };

    @BeforeEach
    void setUp() throws Exception {
        data = Files.createDirectories(dir.resolve("data"));
        blobs = Files.createDirectories(data.resolve("blobs").resolve("ab"));
        Files.writeString(blobs.resolve("ab12"), "blob one");
        Files.writeString(blobs.resolve(".up-1.tmp"), "half written");
        ds = new SingleConnectionDataSource("jdbc:sqlite:" + data.resolve("docs.db") + "?journal_mode=WAL", true);
        ds.setSuppressClose(true);
        sql("CREATE TABLE page (id INTEGER PRIMARY KEY, title TEXT)", "INSERT INTO page (title) VALUES ('first')");
    }

    private void sql(String... statements) throws SQLException {
        try (Connection c = ds.getConnection(); Statement st = c.createStatement()) {
            for (String s : statements) {
                st.execute(s);
            }
        }
    }

    private SqliteBackup docs(int keep, String offBox) {
        return new SqliteBackup(ds, clock, new SqliteBackup.Settings("docs", "docs.db", data.resolve("backups"), keep,
                List.of(new SqliteBackup.Extra("blobs", data.resolve("blobs"))), offBox, Duration.ofSeconds(20)));
    }

    private static String title(Path db) throws SQLException {
        try (Connection c = DriverManager.getConnection("jdbc:sqlite:" + db); var rs = c.createStatement().executeQuery("SELECT title FROM page")) {
            rs.next();
            return rs.getString(1);
        }
    }

    @Test
    void aFileBackupIsCheckedAndOpens() throws Exception {
        SqliteBackup b = new SqliteBackup(ds, clock, new SqliteBackup.Settings("hub", "hub.db", data.resolve("backups"), 3));
        Path made = b.backupNow();
        assertThat(made.getFileName().toString()).matches("hub-\\d{8}-\\d{6}\\.db");
        assertThat(title(made)).isEqualTo("first");
        SqliteBackup.verify(made);
    }

    @Test
    void aDirectoryBackupHoldsTheDatabaseAndHardLinkedBlobsButNoTempFiles() throws Exception {
        Path made = docs(3, "").backupNow();
        assertThat(made.getFileName().toString()).matches("docs-\\d{8}-\\d{6}");
        assertThat(title(made.resolve("docs.db"))).isEqualTo("first");
        Path copy = made.resolve("blobs/ab/ab12");
        assertThat(copy).hasContent("blob one");
        assertThat(Files.isSameFile(copy, blobs.resolve("ab12"))).as("hard link, no extra space").isTrue();
        assertThat(made.resolve("blobs/ab/.up-1.tmp")).doesNotExist();
        assertThat(Files.list(data.resolve("backups")).map(p -> p.getFileName().toString()).toList()).containsExactly(made.getFileName().toString());
    }

    @Test
    void onlyTheNewestAreKeptAndStrangersAreLeftAlone() throws Exception {
        SqliteBackup b = docs(2, "");
        for (int i = 0; i < 4; i++) {
            seconds.addAndGet(86_400);
            b.backupNow();
        }
        Files.writeString(data.resolve("backups/notes.txt"), "x");
        Files.createDirectories(data.resolve("backups/docs-evil"));
        assertThat(b.list()).hasSize(2);
        assertThat(b.list().get(0).getFileName().toString()).isGreaterThan(b.list().get(1).getFileName().toString());
        assertThat(data.resolve("backups/notes.txt")).exists();
        Path a = b.backupNow();
        Path c = b.backupNow();
        assertThat(a).isNotEqualTo(c); // same second
    }

    @Test
    void aCorruptDatabaseFailsTheIntegrityCheck() throws Exception {
        Path bad = dir.resolve("bad.db");
        Files.copy(docs(3, "").backupNow().resolve("docs.db"), bad);
        byte[] bytes = Files.readAllBytes(bad);
        for (int i = 100; i < bytes.length; i += 7) {
            bytes[i] = (byte) 0x5a;
        }
        Files.write(bad, bytes);
        assertThatThrownBy(() -> SqliteBackup.verify(bad)).isInstanceOf(IOException.class).hasMessageContaining("Integrity check");
        assertThatThrownBy(() -> SqliteBackup.verify(dir.resolve("missing.db"))).isInstanceOf(IOException.class);
    }

    @Test
    void restoringABackupBringsBackTheDataAndTheBlobsAndKeepsTheOldDatabase() throws Exception {
        Path made = docs(3, "").backupNow();
        // Later changes: the page is renamed and the blob is garbage-collected.
        sql("UPDATE page SET title = 'changed later'");
        Files.delete(blobs.resolve("ab12"));
        ds.destroy(); // the app is stopped for a restore

        seconds.addAndGet(60);
        Path restored = SqliteBackup.restore(made, data, "docs.db", clock);

        assertThat(title(restored)).isEqualTo("first");
        SqliteBackup.verify(restored);
        assertThat(blobs.resolve("ab12")).hasContent("blob one");
        try (var s = Files.list(data)) {
            List<String> kept = s.map(p -> p.getFileName().toString()).filter(n -> n.startsWith("docs.db.before-restore-")).toList();
            assertThat(kept).isNotEmpty();
            assertThat(title(data.resolve(kept.stream().filter(n -> n.matches("docs\\.db\\.before-restore-\\d{8}-\\d{6}")).findFirst().orElseThrow())))
                    .isEqualTo("changed later");
        }
    }

    @Test
    void aBadBackupIsRefusedAndTheLiveDatabaseIsUntouched() throws Exception {
        Path bad = Files.writeString(dir.resolve("hub-bad.db"), "not a database at all, just text that is long enough");
        ds.destroy();
        assertThat(SqliteBackup.restoreCli(new String[] {"restore-backup", bad.toString(), data.toString(), "docs.db"}, clock)).isEqualTo(1);
        assertThat(title(data.resolve("docs.db"))).isEqualTo("first");
    }

    @Test
    void theOffBoxCommandGetsThePathInItsEnvironment() throws Exception {
        Path remote = Files.createDirectories(dir.resolve("remote"));
        SqliteBackup b = docs(3, "cp -R \"$BACKUP_PATH\" '" + remote + "/' && echo copied $BACKUP_NAME");
        Path made = b.backupLocally();
        SqliteBackup.OffBoxResult r = b.runOffBox(made);
        assertThat(r.ok()).as(r.outputTail()).isTrue();
        assertThat(r.outputTail()).isEqualTo("copied " + made.getFileName());
        assertThat(title(remote.resolve(made.getFileName()).resolve("docs.db"))).isEqualTo("first");
    }

    @Test
    void aFailingOrHangingOffBoxCommandIsReportedAndKilled() throws Exception {
        SqliteBackup failing = docs(3, "echo nope >&2; exit 3");
        assertThat(failing.runOffBox(failing.backupLocally())).satisfies(r -> {
            assertThat(r.exitCode()).isEqualTo(3);
            assertThat(r.outputTail()).isEqualTo("nope");
        });
        SqliteBackup hanging = new SqliteBackup(ds, clock, new SqliteBackup.Settings("docs", "docs.db", data.resolve("backups"), 3,
                List.of(), "sleep 30", Duration.ofMillis(300)));
        long t0 = System.nanoTime();
        assertThat(hanging.runOffBox(hanging.backupLocally()).exitCode()).isEqualTo(-1);
        assertThat(Duration.ofNanos(System.nanoTime() - t0)).isLessThan(Duration.ofSeconds(10));
    }
}
