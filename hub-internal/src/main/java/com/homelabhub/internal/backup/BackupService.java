package com.homelabhub.internal.backup;

import com.homelabhub.common.backup.SqliteBackup;
import java.io.IOException;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Nightly backup of hub.db (plan 6.3) with the shared {@link SqliteBackup}: a {@code VACUUM INTO} copy that must pass
 * {@code PRAGMA integrity_check}, the newest {@code hub.backup.keep} kept, and the optional off-box command
 * ({@code hub.backup.offbox-command}) run after each one.
 */
@Service
public class BackupService {

    private static final Logger log = LoggerFactory.getLogger(BackupService.class);

    private final SqliteBackup backup;

    @Autowired
    public BackupService(DataSource dataSource, Clock clock, @Value("${HUB_DATA_DIR:./data}") String dataDir,
                         @Value("${hub.backup.dir:}") String dir, @Value("${hub.backup.keep:14}") int keep,
                         @Value("${hub.backup.offbox-command:}") String offBoxCommand,
                         @Value("${hub.backup.offbox-timeout:PT1H}") Duration offBoxTimeout) {
        Path target = dir == null || dir.isBlank() ? Path.of(dataDir, "backups") : Path.of(dir);
        this.backup = new SqliteBackup(dataSource, clock,
                new SqliteBackup.Settings("hub", "hub.db", target, keep, List.of(), offBoxCommand, offBoxTimeout));
    }

    public BackupService(DataSource dataSource, Clock clock, String dataDir, String dir, int keep) {
        this(dataSource, clock, dataDir, dir, keep, "", null);
    }

    @Scheduled(cron = "${hub.backup.cron:0 30 3 * * *}")
    void nightly() {
        try {
            backupNow();
        } catch (RuntimeException | IOException e) {
            log.error("Nightly backup failed: {}", e.toString());
        }
    }

    public Path backupNow() throws IOException {
        return backup.backupNow();
    }

    public List<Path> list() throws IOException {
        return backup.list();
    }

    SqliteBackup backup() {
        return backup;
    }
}
