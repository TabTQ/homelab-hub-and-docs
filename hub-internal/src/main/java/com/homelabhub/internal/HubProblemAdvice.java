package com.homelabhub.internal;

import com.homelabhub.common.web.ApiProblemAdvice;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * The hub's one error advice: RFC 9457 fields on every JSON error body, Spring's own errors and unexpected ones in the same
 * shape. Controllers keep their own handlers; the legacy API keeps its wol-server bodies (its advice is ordered first).
 */
@RestControllerAdvice
class HubProblemAdvice extends ApiProblemAdvice {}
