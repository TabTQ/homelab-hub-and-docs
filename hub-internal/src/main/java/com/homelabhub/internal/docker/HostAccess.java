package com.homelabhub.internal.docker;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Suggestion 2: what makes a container able to take over its host. Without {@code allowHostAccess: true} on the host in
 * dashboard.yaml the hub refuses to run or deploy such a container; with it, the findings are shown as warnings.
 *
 * <p>A bind mount is risky when its host path is one of the system folders below (or the root), lies inside a folder that
 * is risky as a whole (/root, /var/lib/docker, /proc, containerd's runtime folder), is a container runtime socket, or is a
 * WRITABLE mount inside a system folder. Read-only mounts of single files such as /etc/localtime stay allowed: they are
 * what most images ask for.
 */
final class HostAccess {

    private HostAccess() {}

    /** These exact paths give the container the run of the host. */
    static final Set<String> SYSTEM = Set.of("/", "/etc", "/root", "/boot", "/proc", "/sys", "/dev", "/var", "/run", "/var/run", "/usr",
            "/lib", "/lib64", "/bin", "/sbin", "/home", "/var/lib", "/var/lib/docker", "/run/containerd", "/var/run/containerd");
    /** Anything inside these is as risky as the folder itself. */
    static final List<String> WHOLE_TREE = List.of("/root", "/var/lib/docker", "/proc", "/run/containerd", "/var/run/containerd");
    /** Inside these, only read-only mounts are allowed. */
    static final List<String> READ_ONLY_TREE = List.of("/etc", "/boot", "/usr", "/lib", "/lib64", "/bin", "/sbin", "/sys", "/dev");
    static final Set<String> RISKY_CAPS = Set.of("ALL", "SYS_ADMIN", "SYS_MODULE", "SYS_PTRACE", "SYS_RAWIO", "DAC_READ_SEARCH");

    static String normalise(String path) {
        String p = path;
        while (p.length() > 1 && p.endsWith("/")) {
            p = p.substring(0, p.length() - 1);
        }
        return p;
    }

    /** @return why mounting this host path is risky, or null when it is not */
    static String riskyMount(String hostPath, boolean readOnly) {
        if (hostPath == null || !hostPath.startsWith("/")) {
            return null;
        }
        String p = normalise(hostPath);
        if (p.endsWith("/docker.sock") || p.endsWith("/containerd.sock") || p.endsWith("/podman.sock")) {
            return "mounts the container runtime socket " + p + " (full control of the host)";
        }
        if (SYSTEM.contains(p)) {
            return "mounts the host folder " + p;
        }
        for (String t : WHOLE_TREE) {
            if (p.startsWith(t + "/")) {
                return "mounts " + p + " from inside " + t;
            }
        }
        if (!readOnly) {
            for (String t : READ_ONLY_TREE) {
                if (p.startsWith(t + "/")) {
                    return "mounts the host system path " + p + " writable (add :ro if read access is enough)";
                }
            }
        }
        return null;
    }

    /**
     * Reads the output of {@code docker compose config --format json} (compose's own normalised view, after .env
     * interpolation and every short syntax expanded) and lists what gives a service access to the host.
     */
    static List<String> composeFindings(String json, ObjectMapper mapper) throws java.io.IOException {
        List<String> out = new ArrayList<>();
        JsonNode services = mapper.readTree(json).path("services");
        var it = services.fields();
        while (it.hasNext()) {
            var e = it.next();
            String svc = e.getKey();
            JsonNode s = e.getValue();
            if (s.path("privileged").asBoolean(false)) {
                out.add("Service " + svc + " runs privileged.");
            }
            if ("host".equals(s.path("pid").asText(""))) {
                out.add("Service " + svc + " shares the host's process namespace (pid: host).");
            }
            if ("host".equals(s.path("userns_mode").asText(""))) {
                out.add("Service " + svc + " turns off user namespace remapping (userns_mode: host).");
            }
            for (JsonNode c : s.path("cap_add")) {
                String cap = c.asText("").toUpperCase(Locale.ROOT).replaceFirst("^CAP_", "");
                if (RISKY_CAPS.contains(cap)) {
                    out.add("Service " + svc + " adds the capability " + cap + ".");
                }
            }
            for (JsonNode so : s.path("security_opt")) {
                String v = so.asText("").replace(':', '=');
                if (v.endsWith("=unconfined")) {
                    out.add("Service " + svc + " turns off a security profile (" + v + ").");
                }
            }
            for (JsonNode v : s.path("volumes")) {
                if (!"bind".equals(v.path("type").asText(""))) {
                    continue;
                }
                String why = riskyMount(v.path("source").asText(null), v.path("read_only").asBoolean(false));
                if (why != null) {
                    out.add("Service " + svc + " " + why + ".");
                }
            }
        }
        return out;
    }
}
