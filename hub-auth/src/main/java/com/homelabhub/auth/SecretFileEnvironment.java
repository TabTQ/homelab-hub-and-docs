package com.homelabhub.auth;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

/**
 * Suggestion 6: the upstream tokens can come from a file instead of an environment variable, so they need not appear in
 * {@code docker inspect} or the process environment. For each NAME below, {@code NAME_FILE=/run/secrets/x} reads the file
 * (trailing newlines and spaces removed) and makes it available as NAME; an empty file leaves NAME unset. Setting both NAME and NAME_FILE is a start-up error,
 * so it is never unclear which one is used. Shared by the hub and Docs; a name the app does not use is simply ignored.
 * (TUNNEL_TOKEN is read by cloudflared itself, which takes {@code --token-file}; see deploy/docs/docker-compose.yml.)
 */
public class SecretFileEnvironment implements EnvironmentPostProcessor, Ordered {

    public static final List<String> NAMES = List.of("PROXMOX_API_TOKEN", "DOCS_CF_API_TOKEN", "DOCS_GH_TOKEN");
    static final String SOURCE = "secretFiles";
    static final int MAX_BYTES = 64 * 1024;

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment env, SpringApplication app) {
        Map<String, Object> values = resolve(env::getProperty);
        if (!values.isEmpty()) {
            env.getPropertySources().addFirst(new MapPropertySource(SOURCE, values));
        }
    }

    interface Lookup {
        String get(String name);
    }

    static Map<String, Object> resolve(Lookup env) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String name : NAMES) {
            String path = env.get(name + "_FILE");
            if (path == null || path.isBlank()) {
                continue;
            }
            String direct = env.get(name);
            if (direct != null && !direct.isEmpty()) {
                throw new IllegalStateException("Both " + name + " and " + name + "_FILE are set. Keep only one (the file is safer).");
            }
            String v = read(name, Path.of(path.strip()));
            if (!v.isEmpty()) {
                out.put(name, v); // an empty file means "not used", so the compose file can list every secret
            }
        }
        return out;
    }

    static String read(String name, Path file) {
        try {
            if (!Files.isRegularFile(file)) {
                throw new IllegalStateException(name + "_FILE points to " + file + ", which is not a readable file.");
            }
            if (Files.size(file) > MAX_BYTES) {
                throw new IllegalStateException(name + "_FILE " + file + " is larger than a token can be.");
            }
            warnIfWritableByOthers(name, file);
            String v = Files.readString(file, StandardCharsets.UTF_8).stripTrailing();
            if (v.indexOf('\n') >= 0 || v.indexOf('\r') >= 0) {
                throw new IllegalStateException(name + "_FILE " + file + " must hold the token on a single line.");
            }
            return v;
        } catch (IOException e) {
            throw new IllegalStateException(name + "_FILE " + file + " could not be read: " + e.getMessage(), e);
        }
    }

    /**
     * Compose mounts secret files with the host file's mode, usually readable by everyone inside the container; that is
     * fine (the container has one user). Writable by others is not: anyone on the host could swap the token.
     */
    private static void warnIfWritableByOthers(String name, Path file) {
        try {
            Set<PosixFilePermission> p = Files.getPosixFilePermissions(file);
            if (p.contains(PosixFilePermission.OTHERS_WRITE) || p.contains(PosixFilePermission.GROUP_WRITE)) {
                System.err.println("WARNING: " + name + "_FILE " + file + " is writable by other users. Run: chmod 600 " + file);
            }
        } catch (UnsupportedOperationException | IOException ignored) {
            // not a POSIX file system
        }
    }

    @Override
    public int getOrder() {
        // after the system environment and application.yml are in place, so NAME and NAME_FILE are both visible
        return Ordered.LOWEST_PRECEDENCE;
    }
}
