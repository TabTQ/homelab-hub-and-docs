package com.homelabhub.internal.legacy;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * hub.legacy.*  Controls the wol-server compatibility routes (plan 9.5, decision D15).
 *
 * @param allowedNetworks addresses or CIDR ranges allowed to call the routes without the key (HUB_LEGACY_ALLOWED_NETWORKS).
 *                        The key itself is the secret LEGACY_API_KEY (secrets.env), sent as {@code Authorization: Bearer}.
 */
@ConfigurationProperties(prefix = "hub.legacy")
public record LegacyProperties(Boolean enabled, Boolean blockCrossSite, List<String> allowedNetworks) {
    public LegacyProperties {
        enabled = enabled == null || enabled;
        blockCrossSite = blockCrossSite == null || blockCrossSite;
        allowedNetworks = allowedNetworks == null ? List.of() : allowedNetworks.stream().filter(s -> s != null && !s.isBlank()).map(String::strip).toList();
    }
}
