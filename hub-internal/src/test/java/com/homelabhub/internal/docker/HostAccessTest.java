package com.homelabhub.internal.docker;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

class HostAccessTest {

    @Test
    void mounts() {
        for (String p : new String[] {"/", "/etc", "/etc/", "/root", "/root/.ssh", "/var/lib/docker/volumes", "/proc/1", "/run/docker.sock",
                "/var/run/docker.sock", "/home/me/.docker/run/docker.sock", "/var", "/run", "/sys", "/dev", "/usr", "/home"}) {
            assertThat(HostAccess.riskyMount(p, true)).as(p).isNotNull();
        }
        for (String p : new String[] {"/etc/sudoers.d", "/boot/firmware", "/usr/local/bin", "/sys/fs/cgroup"}) {
            assertThat(HostAccess.riskyMount(p, false)).as(p + " writable").isNotNull();
            assertThat(HostAccess.riskyMount(p, true)).as(p + " read-only").isNull();
        }
        for (String p : new String[] {"/srv/media", "/home/me/photos", "/opt/app/data", "/mnt/disk", "/etc/localtime"}) {
            assertThat(HostAccess.riskyMount(p, p.equals("/etc/localtime"))).as(p).isNull();
        }
        assertThat(HostAccess.riskyMount("named-volume", false)).isNull();
    }

    @Test
    void composeFindings() throws Exception {
        String json = """
                {"services":{
                  "ok":{"image":"nginx","network_mode":"host","volumes":[{"type":"bind","source":"/srv/www","target":"/w","read_only":true}]},
                  "bad":{"image":"x","privileged":true,"pid":"host","userns_mode":"host","cap_add":["CAP_SYS_MODULE","NET_ADMIN"],
                         "security_opt":["seccomp:unconfined"],
                         "volumes":[{"type":"bind","source":"/","target":"/host"},{"type":"volume","source":"/etc","target":"/x"}]}}}""";
        assertThat(HostAccess.composeFindings(json, new ObjectMapper())).containsExactly(
                "Service bad runs privileged.",
                "Service bad shares the host's process namespace (pid: host).",
                "Service bad turns off user namespace remapping (userns_mode: host).",
                "Service bad adds the capability SYS_MODULE.",
                "Service bad turns off a security profile (seccomp=unconfined).",
                "Service bad mounts the host folder /.");
        assertThat(HostAccess.composeFindings("{\"services\":{}}", new ObjectMapper())).isEmpty();
    }
}
