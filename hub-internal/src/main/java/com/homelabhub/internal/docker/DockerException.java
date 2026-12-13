package com.homelabhub.internal.docker;

import org.springframework.http.HttpStatus;

/** A failure with an HTTP status, a code the browser can act on, and a message that is safe to show. */
public class DockerException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final Long retryAfterSeconds;

    public DockerException(HttpStatus status, String code, String message) {
        this(status, code, message, null);
    }

    public DockerException(HttpStatus status, String code, String message, Long retryAfterSeconds) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    /** Only for 429 answers: when to try again. */
    public Long retryAfterSeconds() {
        return retryAfterSeconds;
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    static DockerException bad(String message) {
        return new DockerException(HttpStatus.BAD_REQUEST, "invalid", message);
    }
}
