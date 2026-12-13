package com.homelabhub.docspub;

import com.homelabhub.common.web.ApiProblemAdvice;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** RFC 9457 fields on JSON error bodies; unexpected errors answered without their cause. */
@RestControllerAdvice
class DocsPublicProblemAdvice extends ApiProblemAdvice {}
