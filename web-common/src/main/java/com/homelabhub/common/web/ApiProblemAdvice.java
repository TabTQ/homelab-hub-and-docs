package com.homelabhub.common.web;

import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.context.request.async.AsyncRequestTimeoutException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

/**
 * The base of each app's one {@code @RestControllerAdvice}. It
 * <ul>
 *   <li>adds the RFC 9457 fields to every JSON error body a controller or handler returns (a map with an {@code error}
 *       field, status 400 or more) and marks it {@code application/problem+json}, keeping all existing fields;</li>
 *   <li>answers Spring MVC's own errors (unknown route, wrong method, unreadable body, ...) in the same shape;</li>
 *   <li>answers anything unexpected with a 500 that says nothing about the cause; the cause goes to the log.</li>
 * </ul>
 * An app's subclass adds its own handlers. Handlers declared on a controller still win, and so does a narrower advice
 * ordered before this one (the hub's legacy API keeps its exact wol-server bodies that way).
 */
public abstract class ApiProblemAdvice implements ResponseBodyAdvice<Object> {

    private static final Logger log = LoggerFactory.getLogger(ApiProblemAdvice.class);

    @Override
    public boolean supports(MethodParameter returnType, Class<? extends HttpMessageConverter<?>> converterType) {
        return true;
    }

    @Override
    public Object beforeBodyWrite(Object body, MethodParameter returnType, MediaType contentType,
                                  Class<? extends HttpMessageConverter<?>> converterType, ServerHttpRequest request, ServerHttpResponse response) {
        if (!(response instanceof ServletServerHttpResponse servlet) || servlet.getServletResponse().getStatus() < 400) {
            return body;
        }
        int status = servlet.getServletResponse().getStatus();
        if (body instanceof Map<?, ?> map && map.containsKey("error") && isJson(contentType)) {
            response.getHeaders().setContentType(MediaType.APPLICATION_PROBLEM_JSON);
            // Wrapped: Jackson would otherwise write it with the handler's declared type (say Map<String, String>), which
            // the number in "status" does not fit.
            return new ProblemBody(Problems.enrich(status, map));
        }
        if (body instanceof ProblemDetail pd) {
            if (pd.getProperties() == null || !pd.getProperties().containsKey("error")) {
                pd.setProperty("error", Problems.code(pd.getStatus()));
            }
            if (pd.getProperties() == null || !pd.getProperties().containsKey("message")) {
                pd.setProperty("message", pd.getDetail() == null ? Problems.title(pd.getStatus()) : pd.getDetail());
            }
        }
        return body;
    }

    private static boolean isJson(MediaType t) {
        return t != null && (t.isCompatibleWith(MediaType.APPLICATION_JSON) || "json".equals(t.getSubtypeSuffix()));
    }

    /** Spring MVC's own exceptions (404 for an unknown route, 405, 415, a missing parameter, ...). */
    @ExceptionHandler({jakarta.servlet.ServletException.class, org.springframework.web.ErrorResponseException.class})
    protected ResponseEntity<Map<String, Object>> springError(Exception e, HttpServletResponse res) throws Exception {
        if (!(e instanceof ErrorResponse er) || e instanceof AsyncRequestTimeoutException || res.isCommitted()) {
            throw e; // an event stream that ended, a response already sent, or not one of Spring's: default handling
        }
        HttpStatusCode status = er.getStatusCode();
        String detail = er.getBody().getDetail();
        return ResponseEntity.status(status).headers(er.getHeaders())
                .body(Problems.body(status.value(), Problems.code(status.value()), detail == null ? Problems.title(status.value()) : detail));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    protected ResponseEntity<Map<String, Object>> unreadable(Exception e) {
        return ResponseEntity.badRequest().body(Problems.body(400, "invalid", "The request could not be read."));
    }

    /** The cause is logged, never sent: exception messages can carry paths, hosts or SQL. */
    @ExceptionHandler(Exception.class)
    protected ResponseEntity<Map<String, Object>> unexpected(Exception e, HttpServletResponse res) throws Exception {
        if (res.isCommitted() || e.getClass().getName().startsWith("org.springframework.security.")) {
            throw e; // the security filters answer 401/403 themselves
        }
        log.error("Unexpected error", e);
        return ResponseEntity.internalServerError().body(Problems.body(500, "internal", "Something went wrong on the server. The log has the details."));
    }

    /** A problem body written field by field, whatever type the handler declared. */
    public record ProblemBody(@com.fasterxml.jackson.annotation.JsonValue Map<String, Object> fields) {}
}
