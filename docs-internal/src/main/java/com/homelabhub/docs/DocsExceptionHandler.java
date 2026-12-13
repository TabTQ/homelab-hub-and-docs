package com.homelabhub.docs;

import com.homelabhub.common.web.ApiProblemAdvice;
import com.homelabhub.common.web.Problems;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

/**
 * The Docs app's one error advice. Bodies keep {@code error}, {@code message} and any extras, and gain the RFC 9457 fields.
 * Only messages written for people are shown: those of {@link DocsException}, an invalid document and a refused bundle.
 * Any other IllegalArgumentException gets a fixed sentence; its own message (which may come from a library) goes to the log.
 */
@RestControllerAdvice
class DocsExceptionHandler extends ApiProblemAdvice {

    private static final Logger log = LoggerFactory.getLogger(DocsExceptionHandler.class);

    @ExceptionHandler(DocsException.class)
    ResponseEntity<Map<String, Object>> docs(DocsException e) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", e.code());
        body.put("message", e.getMessage());
        body.putAll(e.extra());
        ResponseEntity.BodyBuilder b = ResponseEntity.status(e.status());
        if (e.extra().get("retryAfterSeconds") instanceof Number n) {
            b.header("Retry-After", String.valueOf(n.longValue()));
        }
        return b.body(Problems.enrich(e.status().value(), body));
    }

    @ExceptionHandler({DocSchema.InvalidDocException.class, BundleReader.BadBundleException.class})
    ResponseEntity<Map<String, Object>> invalid(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(Problems.body(400, "invalid", String.valueOf(e.getMessage())));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<Map<String, Object>> otherInvalid(IllegalArgumentException e) {
        log.info("Refused a request: {}", e.toString());
        return ResponseEntity.badRequest().body(Problems.body(400, "invalid", "The request is not valid."));
    }

    @ExceptionHandler({MaxUploadSizeExceededException.class, BlobStore.TooLargeException.class})
    ResponseEntity<Map<String, Object>> tooLarge(Exception e) {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(Problems.body(413, "too_large",
                e instanceof BlobStore.TooLargeException ? e.getMessage() : "The upload is too large."));
    }
}
