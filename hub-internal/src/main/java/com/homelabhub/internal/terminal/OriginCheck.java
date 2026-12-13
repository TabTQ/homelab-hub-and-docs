package com.homelabhub.internal.terminal;

import com.homelabhub.auth.HostAllowlist;

/**
 * Cross-site WebSocket hijacking defence (plan 5.3). The rule itself now lives in hub-auth ({@link com.homelabhub.auth.OriginCheck})
 * because every non-GET request is checked with it too (suggestion 3).
 */
final class OriginCheck {

    private OriginCheck() {}

    static boolean allowed(String origin, String hostHeader, HostAllowlist allowlist) {
        return com.homelabhub.auth.OriginCheck.allowed(origin, hostHeader, allowlist);
    }
}
