package com.homelabhub.docs;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipInputStream;

/**
 * Reads an uploaded webapp (plan 5.3): a single index.html, or a ZIP. Every entry is checked before anything is stored:
 * no absolute paths, no "..", no backslashes or drive letters, no symlinks, allowed extensions only, at most 500 files and
 * 60 MB unpacked, compression ratio at most 100. Sizes are counted while reading, never taken from the ZIP headers.
 */
public final class BundleReader {

    public static final int MAX_ENTRIES = 500;
    public static final long MAX_UNPACKED = 60L * 1024 * 1024;
    public static final int MAX_RATIO = 100;

    static final Map<String, String> TYPES = Map.ofEntries(
            Map.entry("html", "text/html; charset=utf-8"), Map.entry("htm", "text/html; charset=utf-8"),
            Map.entry("css", "text/css; charset=utf-8"), Map.entry("js", "text/javascript; charset=utf-8"),
            Map.entry("mjs", "text/javascript; charset=utf-8"), Map.entry("json", "application/json"),
            Map.entry("map", "application/json"), Map.entry("png", "image/png"), Map.entry("jpg", "image/jpeg"),
            Map.entry("jpeg", "image/jpeg"), Map.entry("gif", "image/gif"), Map.entry("webp", "image/webp"),
            Map.entry("svg", "image/svg+xml"), Map.entry("ico", "image/x-icon"), Map.entry("woff", "font/woff"),
            Map.entry("woff2", "font/woff2"), Map.entry("ttf", "font/ttf"), Map.entry("otf", "font/otf"),
            Map.entry("wasm", "application/wasm"), Map.entry("csv", "text/csv; charset=utf-8"),
            Map.entry("txt", "text/plain; charset=utf-8"), Map.entry("md", "text/markdown; charset=utf-8"),
            Map.entry("xml", "application/xml"));

    /** One file of the bundle, in memory (the byte[] reader used by tests). */
    public record Entry(String path, byte[] bytes, String mime) {}

    public static final class BadBundleException extends IllegalArgumentException {
        public BadBundleException(String message) {
            super(message);
        }
    }

    private BundleReader() {}

    /** A single uploaded HTML file becomes a one-file bundle. */
    public static List<Entry> singleHtml(byte[] bytes) {
        return List.of(new Entry("index.html", bytes, TYPES.get("html")));
    }

    public static boolean looksLikeZip(byte[] head) {
        return head.length >= 4 && head[0] == 'P' && head[1] == 'K' && (head[2] == 3 || head[2] == 5) && (head[3] == 4 || head[3] == 6);
    }

    /** Receives one checked file of the bundle; {@code in} holds exactly that file's bytes. */
    @FunctionalInterface
    public interface Sink<T> {
        T accept(String path, String mime, InputStream in) throws IOException;
    }

    /** Opens the ZIP once more for each pass and reads bytes at a position (for the central directory). */
    interface Source {
        InputStream open() throws IOException;

        long size() throws IOException;

        byte[] read(long position, int length) throws IOException;
    }

    /** Reads a whole ZIP held in memory (tests and small callers). */
    public static List<Entry> zip(byte[] data) throws IOException {
        Source src = new Source() {
            public InputStream open() {
                return new ByteArrayInputStream(data);
            }

            public long size() {
                return data.length;
            }

            public byte[] read(long position, int length) {
                return Arrays.copyOfRange(data, (int) position, (int) position + length);
            }
        };
        return read(src, (path, mime, in) -> new Entry(path, in.readAllBytes(), mime));
    }

    /**
     * Reads a ZIP from a file without holding it in memory: a first pass checks every entry (names, count, sizes counted
     * while reading, compression ratio, index.html), and only then a second pass hands each file to {@code sink}, so a bad
     * upload stores nothing.
     */
    public static <T> List<T> zip(Path file, Sink<T> sink) throws IOException {
        Source src = new Source() {
            public InputStream open() throws IOException {
                return new BufferedInputStream(Files.newInputStream(file), 64 * 1024);
            }

            public long size() throws IOException {
                return Files.size(file);
            }

            public byte[] read(long position, int length) throws IOException {
                ByteBuffer buf = ByteBuffer.allocate(length);
                try (FileChannel ch = FileChannel.open(file, StandardOpenOption.READ)) {
                    while (buf.hasRemaining()) {
                        if (ch.read(buf, position + buf.position()) < 0) {
                            throw new BadBundleException("The file is not a valid ZIP.");
                        }
                    }
                }
                return buf.array();
            }
        };
        return read(src, sink);
    }

    private static <T> List<T> read(Source src, Sink<T> sink) throws IOException {
        Set<String> links = symlinks(src);
        long compressedSize = src.size();
        // Pass 1: check everything, keep only names.
        Map<String, String> names = new LinkedHashMap<>(); // lower-cased path -> path
        long total = 0;
        byte[] chunk = new byte[64 * 1024];
        try (ZipInputStream z = new ZipInputStream(src.open(), StandardCharsets.UTF_8)) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) {
                String raw = e.getName();
                if (e.isDirectory()) {
                    checkPath(raw.endsWith("/") ? raw.substring(0, raw.length() - 1) : raw, true);
                    continue;
                }
                if (links.contains(raw)) {
                    throw new BadBundleException("The ZIP contains a symbolic link (" + shown(raw) + "). Links are not allowed.");
                }
                String path = checkPath(raw, false);
                if (names.size() >= MAX_ENTRIES) {
                    throw new BadBundleException("The ZIP has more than " + MAX_ENTRIES + " files.");
                }
                int n;
                while ((n = z.read(chunk)) > 0) {
                    total += n;
                    if (total > MAX_UNPACKED) {
                        throw new BadBundleException("The ZIP unpacks to more than 60 MB.");
                    }
                    if (compressedSize > 0 && total > compressedSize * MAX_RATIO && total > 1024 * 1024) {
                        throw new BadBundleException("The ZIP is compressed suspiciously well (more than 100:1). It looks like a zip bomb.");
                    }
                }
                if (names.containsKey(path.toLowerCase(Locale.ROOT))) {
                    throw new BadBundleException("The ZIP contains " + shown(path) + " twice.");
                }
                names.put(path.toLowerCase(Locale.ROOT), path);
            }
        } catch (ZipException ex) {
            throw new BadBundleException("The file is not a valid ZIP.");
        }
        String prefix = singleFolder(List.copyOf(names.values()));
        if (names.values().stream().noneMatch(x -> x.equals(prefix + "index.html"))) {
            throw new BadBundleException("The ZIP has no index.html at the top (or inside one top folder).");
        }
        // Pass 2: the same entries again, now handed on one at a time.
        List<T> out = new ArrayList<>();
        try (ZipInputStream z = new ZipInputStream(src.open(), StandardCharsets.UTF_8)) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) {
                if (e.isDirectory()) {
                    continue;
                }
                String path = names.get(e.getName().toLowerCase(Locale.ROOT));
                if (path == null || !path.equals(e.getName())) {
                    throw new BadBundleException("The ZIP changed while it was read.");
                }
                String stripped = path.substring(prefix.length());
                out.add(sink.accept(stripped, mime(stripped), new FilterInputStream(z) {
                    @Override
                    public void close() {
                        // the sink must not close the ZIP stream
                    }
                }));
            }
        } catch (ZipException ex) {
            throw new BadBundleException("The file is not a valid ZIP.");
        }
        return out;
    }

    /** The one top folder ("app/") everything sits in when there is no top index.html, else "". */
    static String singleFolder(List<String> paths) {
        if (paths.isEmpty() || paths.contains("index.html")) {
            return "";
        }
        int slash = paths.get(0).indexOf('/');
        if (slash < 0) {
            return "";
        }
        String prefix = paths.get(0).substring(0, slash + 1);
        return paths.stream().allMatch(x -> x.startsWith(prefix)) ? prefix : "";
    }

    static String checkPath(String raw, boolean directory) {
        if (raw == null || raw.isEmpty() || raw.length() > 300) {
            throw new BadBundleException("The ZIP contains an entry with an empty or very long name.");
        }
        if (raw.indexOf('\\') >= 0 || raw.indexOf('\0') >= 0) {
            throw new BadBundleException("The ZIP contains a path with a backslash (" + shown(raw) + ").");
        }
        if (raw.startsWith("/") || raw.matches("^[A-Za-z]:.*")) {
            throw new BadBundleException("The ZIP contains an absolute path (" + shown(raw) + ").");
        }
        String[] parts = raw.split("/", -1);
        for (String p : parts) {
            if (p.isEmpty() || p.equals(".") || p.equals("..")) {
                throw new BadBundleException("The ZIP contains a path that leaves its folder (" + shown(raw) + ").");
            }
            for (int i = 0; i < p.length(); i++) {
                char c = p.charAt(i);
                if (c < 0x20 || c == 0x7f || c == ':' || c == '?' || c == '#' || c == '%') {
                    throw new BadBundleException("The ZIP contains a file name with characters that are not allowed (" + shown(raw) + ").");
                }
            }
        }
        if (directory) {
            return raw;
        }
        if (parts[parts.length - 1].startsWith(".")) {
            throw new BadBundleException("Hidden files are not allowed (" + shown(raw) + "). Remove them from the ZIP.");
        }
        if (mime(raw) == null) {
            throw new BadBundleException("The file type of " + shown(raw) + " is not allowed. Allowed: " + String.join(", ", allowedExtensions()) + ".");
        }
        return raw;
    }

    static String mime(String path) {
        int dot = path.lastIndexOf('.');
        return dot < 0 ? null : TYPES.get(path.substring(dot + 1).toLowerCase(Locale.ROOT));
    }

    static List<String> allowedExtensions() {
        return TYPES.keySet().stream().sorted().toList();
    }

    /**
     * Names of the entries the central directory marks as Unix symlinks (made by Unix, mode S_IFLNK in the upper 16 bits of
     * the external attributes). ZipInputStream never shows these attributes, so the directory is read here directly. Only
     * the end record and the central directory are read, never the whole file.
     */
    static Set<String> symlinks(Source src) throws IOException {
        long size = src.size();
        if (size < 22) {
            throw new BadBundleException("The file is not a valid ZIP.");
        }
        int tailLength = (int) Math.min(size, 22 + 65535);
        long tailStart = size - tailLength;
        byte[] tail = src.read(tailStart, tailLength);
        int eocd = -1;
        for (int i = tail.length - 22; i >= 0; i--) {
            if (u32(tail, i) == 0x06054b50L) {
                eocd = i;
                break;
            }
        }
        if (eocd < 0) {
            throw new BadBundleException("The file is not a valid ZIP.");
        }
        int count = u16(tail, eocd + 10);
        long dirSize = u32(tail, eocd + 12);
        long offset = u32(tail, eocd + 16);
        if (offset + dirSize > tailStart + eocd || dirSize > 16L * 1024 * 1024) {
            throw new BadBundleException("The file is not a valid ZIP.");
        }
        byte[] dir = src.read(offset, (int) dirSize);
        Set<String> out = new java.util.HashSet<>();
        int p = 0;
        for (int n = 0; n < count; n++) {
            if (p + 46 > dir.length || u32(dir, p) != 0x02014b50L) {
                throw new BadBundleException("The file is not a valid ZIP.");
            }
            int madeBy = u16(dir, p + 4) >> 8;
            int nameLen = u16(dir, p + 28);
            int extraLen = u16(dir, p + 30);
            int commentLen = u16(dir, p + 32);
            long ext = u32(dir, p + 38);
            if (p + 46 + nameLen > dir.length) {
                throw new BadBundleException("The file is not a valid ZIP.");
            }
            if (madeBy == 3 && ((ext >>> 16) & 0xF000) == 0xA000) {
                out.add(new String(dir, p + 46, nameLen, StandardCharsets.UTF_8));
            }
            p += 46 + nameLen + extraLen + commentLen;
        }
        return out;
    }

    private static int u16(byte[] b, int i) {
        return (b[i] & 0xff) | (b[i + 1] & 0xff) << 8;
    }

    private static long u32(byte[] b, int i) {
        return (u16(b, i) | (long) u16(b, i + 2) << 16) & 0xffffffffL;
    }

    private static String shown(String s) {
        String flat = s.replaceAll("[\\p{Cntrl}]", "?");
        return flat.length() > 80 ? flat.substring(0, 80) + "…" : flat;
    }

}
