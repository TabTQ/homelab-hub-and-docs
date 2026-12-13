package com.homelabhub.docs;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class DocsExceptionHandlerTest {

    private final DocsExceptionHandler handler = new DocsExceptionHandler();

    @Test
    void anArbitraryIllegalArgumentIsNotEchoed() {
        Map<String, Object> body = handler.otherInvalid(new IllegalArgumentException("Illegal char at /srv/docs/data/x.db")).getBody();
        assertThat(body).containsEntry("error", "invalid").containsEntry("message", "The request is not valid.")
                .containsEntry("status", 400).containsEntry("title", "Bad Request");
        assertThat(body.toString()).doesNotContain("/srv/docs");
    }

    @Test
    void messagesWrittenForPeopleAreShownWithTheProblemFields() {
        assertThat(handler.invalid(new BundleReader.BadBundleException("The ZIP has no index.html.")).getBody())
                .containsEntry("message", "The ZIP has no index.html.").containsEntry("detail", "The ZIP has no index.html.");
        var busy = handler.docs(new DocsException(HttpStatus.TOO_MANY_REQUESTS, "busy", "Try again.", Map.of("retryAfterSeconds", 5)));
        assertThat(busy.getHeaders().getFirst("Retry-After")).isEqualTo("5");
        assertThat(busy.getBody()).containsEntry("error", "busy").containsEntry("retryAfterSeconds", 5)
                .containsEntry("type", "urn:homelab-hub:problem:busy").containsEntry("status", 429);
    }
}
