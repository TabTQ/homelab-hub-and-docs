package com.homelabhub.common.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestIdFilterTest {

    private String run(String given, MockHttpServletResponse res) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/x");
        if (given != null) {
            req.addHeader(RequestIdFilter.HEADER, given);
        }
        AtomicReference<String> seen = new AtomicReference<>();
        new RequestIdFilter().doFilter(req, res, (rq, rs) -> seen.set(MDC.get(RequestIdFilter.MDC_KEY)));
        assertThat(MDC.get(RequestIdFilter.MDC_KEY)).isNull(); // cleaned up after the request
        return seen.get();
    }

    @Test
    void keepsAPlainIdFromTheCallerAndEchoesIt() throws Exception {
        MockHttpServletResponse res = new MockHttpServletResponse();
        assertThat(run("abc-123.proxy", res)).isEqualTo("abc-123.proxy");
        assertThat(res.getHeader("X-Request-Id")).isEqualTo("abc-123.proxy");
    }

    @Test
    void makesANewIdWhenNoneOrAnUnsafeOneIsGiven() throws Exception {
        MockHttpServletResponse a = new MockHttpServletResponse();
        String made = run(null, a);
        assertThat(made).matches("[0-9a-f-]{36}").isEqualTo(a.getHeader("X-Request-Id"));
        MockHttpServletResponse b = new MockHttpServletResponse();
        assertThat(run("evil\r\nSet-Cookie: x=1", b)).matches("[0-9a-f-]{36}");
        assertThat(run("x".repeat(65), new MockHttpServletResponse())).hasSize(36);
    }
}
