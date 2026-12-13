package com.homelabhub.docs;

import com.homelabhub.common.backup.SqliteBackup;
import java.io.IOException;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Nightly backup of Docs (docs plan 5.2) with the shared {@link SqliteBackup}: a directory {@code docs-<stamp>/} with a
 * checked {@code VACUUM INTO} copy of docs.db and the blob store (hard links, so unchanged blobs take no extra space), the
 * newest {@code docs.backup.keep} kept, and the optional off-box command ({@code docs.backup.offbox-command}).
 */
@Service
public class DocsBackupService {

    private static final Logger log = LoggerFactory.getLogger(DocsBackupService.class);

    private final SqliteBackup backup;

    public DocsBackupService(DataSource dataSource, Clock clock, BlobStore blobs, @Value("${docs.data-dir:./data}") String dataDir,
                             @Value("${docs.backup.dir:}") String dir, @Value("${docs.backup.keep:14}") int keep,
                             @Value("${docs.backup.offbox-command:}") String offBoxCommand,
                             @Value("${docs.backup.offbox-timeout:PT1H}") Duration offBoxTimeout) {
        Path target = dir == null || dir.isBlank() ? Path.of(dataDir, "backups") : Path.of(dir);
        this.backup = new SqliteBackup(dataSource, clock, new SqliteBackup.Settings("docs", "docs.db", target, keep,
                List.of(new SqliteBackup.Extra("blobs", blobs.root())), offBoxCommand, offBoxTimeout));
    }

    @Scheduled(cron = "${docs.backup.cron:0 40 3 * * *}")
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
}
