package gh.premiumcollections.live;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

final class PublisherAppOrigin {
    private PublisherAppOrigin() {}

    static String resolveConfiguredOrigin(String configuredServerUrl, String currentWebViewUrl) {
        String configuredOrigin = requireSecureOrigin(configuredServerUrl);
        String currentOrigin = requireSecureOrigin(currentWebViewUrl);
        if (!configuredOrigin.equals(currentOrigin)) {
            throw new IllegalArgumentException(
                    "The Android publisher must use the configured Premium Collections origin."
            );
        }
        return configuredOrigin;
    }

    static String requireSecureOrigin(String value) {
        if (value == null || value.trim().isEmpty()) {
            throw new IllegalArgumentException(
                    "Configure CAPACITOR_SERVER_URL to the deployed HTTPS application origin before using Android publishing."
            );
        }
        try {
            URI uri = new URI(value.trim());
            String host = uri.getHost();
            if (!uri.isAbsolute()
                    || !"https".equalsIgnoreCase(uri.getScheme())
                    || host == null
                    || uri.getRawUserInfo() != null
                    || uri.getRawQuery() != null
                    || uri.getRawFragment() != null
                    || isLocalHost(host)
                    || uri.getPort() == 0
                    || uri.getPort() > 65535) {
                throw new IllegalArgumentException(
                        "The Android publisher requires a trusted HTTPS application origin."
                );
            }
            String normalizedHost = host.toLowerCase(Locale.ROOT);
            if (normalizedHost.startsWith("[") && normalizedHost.endsWith("]")) {
                normalizedHost = normalizedHost.substring(1, normalizedHost.length() - 1);
            }
            int port = uri.getPort();
            String authorityHost = normalizedHost.contains(":")
                    ? "[" + normalizedHost + "]"
                    : normalizedHost;
            return "https://" + authorityHost
                    + (port > 0 && port != 443 ? ":" + port : "");
        } catch (URISyntaxException error) {
            throw new IllegalArgumentException(
                    "The configured Android publisher origin is invalid."
            );
        }
    }

    private static boolean isLocalHost(String host) {
        String normalized = host.toLowerCase(Locale.ROOT);
        return "localhost".equals(normalized)
                || "localhost.localdomain".equals(normalized)
                || "127.0.0.1".equals(normalized)
                || "::1".equals(normalized)
                || "[::1]".equals(normalized);
    }
}
