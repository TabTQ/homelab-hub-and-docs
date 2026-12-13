package com.homelabhub.auth;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * A list of IP addresses and CIDR ranges (192.0.2.10, 192.0.2.0/24, fd7a:115c:a1e0::/48). Parsing never does a DNS lookup:
 * anything that is not an IP literal is refused, both in the configuration and in the addresses checked against it.
 */
public final class IpRanges {

    private record Range(byte[] network, int prefix) {
        boolean contains(byte[] addr) {
            if (addr.length != network.length) {
                return false;
            }
            int full = prefix / 8;
            for (int i = 0; i < full; i++) {
                if (addr[i] != network[i]) {
                    return false;
                }
            }
            int rest = prefix % 8;
            if (rest == 0) {
                return true;
            }
            int mask = (0xFF << (8 - rest)) & 0xFF;
            return (addr[full] & mask) == (network[full] & mask);
        }
    }

    private final List<Range> ranges;

    private IpRanges(List<Range> ranges) {
        this.ranges = List.copyOf(ranges);
    }

    public static IpRanges empty() {
        return new IpRanges(List.of());
    }

    /**
     * @throws IllegalArgumentException naming the first entry that is not an address or a range, so a typo stops startup
     *                                  instead of silently trusting (or refusing) the wrong clients
     */
    public static IpRanges parse(Collection<String> entries, String settingName) {
        List<Range> out = new ArrayList<>();
        if (entries != null) {
            for (String raw : entries) {
                if (raw == null || raw.isBlank()) {
                    continue;
                }
                String e = raw.strip();
                int slash = e.indexOf('/');
                String addrText = slash < 0 ? e : e.substring(0, slash);
                byte[] addr = literal(addrText);
                if (addr == null) {
                    throw new IllegalArgumentException(settingName + ": '" + e + "' is not an IP address or a range such as 192.0.2.0/24.");
                }
                int max = addr.length * 8;
                int prefix = max;
                if (slash >= 0) {
                    String p = e.substring(slash + 1);
                    if (p.isEmpty() || p.length() > 3 || !p.chars().allMatch(Character::isDigit)) {
                        throw new IllegalArgumentException(settingName + ": '" + e + "' has an invalid prefix length.");
                    }
                    prefix = Integer.parseInt(p);
                    if (prefix > max) {
                        throw new IllegalArgumentException(settingName + ": '" + e + "' has a prefix longer than " + max + ".");
                    }
                }
                out.add(new Range(addr, prefix));
            }
        }
        return new IpRanges(out);
    }

    public boolean isEmpty() {
        return ranges.isEmpty();
    }

    public boolean contains(String address) {
        if (ranges.isEmpty()) {
            return false;
        }
        byte[] addr = literal(address);
        if (addr == null) {
            return false;
        }
        for (Range r : ranges) {
            if (r.contains(addr)) {
                return true;
            }
        }
        // An IPv4 client may show up as ::ffff:a.b.c.d on a dual-stack socket.
        if (addr.length == 16 && isMappedV4(addr)) {
            byte[] v4 = java.util.Arrays.copyOfRange(addr, 12, 16);
            for (Range r : ranges) {
                if (r.contains(v4)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean isMappedV4(byte[] a) {
        for (int i = 0; i < 10; i++) {
            if (a[i] != 0) {
                return false;
            }
        }
        return (a[10] & 0xFF) == 0xFF && (a[11] & 0xFF) == 0xFF;
    }

    /** The address bytes of an IPv4 or IPv6 literal, or null. Only strings made of address characters reach InetAddress. */
    public static byte[] literal(String s) {
        if (s == null) {
            return null;
        }
        String t = s.strip();
        if (t.startsWith("[") && t.endsWith("]")) {
            t = t.substring(1, t.length() - 1);
        }
        if (t.isEmpty() || t.length() > 45) {
            return null;
        }
        int pct = t.indexOf('%'); // zone id (fe80::1%eth0): the range check ignores it
        if (pct >= 0) {
            t = t.substring(0, pct);
        }
        if (t.indexOf(':') < 0) {
            return ipv4(t);
        }
        for (int i = 0; i < t.length(); i++) {
            char c = t.charAt(i);
            boolean ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') || c == ':' || c == '.';
            if (!ok) {
                return null;
            }
        }
        try {
            // With only hex digits, colons and dots this is parsed as a literal; InetAddress never resolves it.
            byte[] b = InetAddress.getByName(t).getAddress();
            return b.length == 16 || b.length == 4 ? b : null;
        } catch (UnknownHostException e) {
            return null;
        }
    }

    private static byte[] ipv4(String t) {
        String[] parts = t.split("\\.", -1);
        if (parts.length != 4) {
            return null;
        }
        byte[] out = new byte[4];
        for (int i = 0; i < 4; i++) {
            String p = parts[i];
            if (p.isEmpty() || p.length() > 3) {
                return null;
            }
            int v = 0;
            for (int j = 0; j < p.length(); j++) {
                char c = p.charAt(j);
                if (c < '0' || c > '9') {
                    return null;
                }
                v = v * 10 + (c - '0');
            }
            if (v > 255) {
                return null;
            }
            out[i] = (byte) v;
        }
        return out;
    }
}
