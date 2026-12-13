package com.homelabhub.internal.legacy;

import com.homelabhub.internal.audit.AuditLog;
import com.homelabhub.internal.audit.AuditLog.Result;
import com.homelabhub.internal.config.ConfigStore;
import com.homelabhub.internal.config.DashboardConfig;
import com.homelabhub.internal.legacy.LegacyModels.*;
import com.homelabhub.internal.proxmox.GuestStatus;
import com.homelabhub.internal.proxmox.GuestType;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import com.homelabhub.internal.proxmox.ProxmoxException;
import com.homelabhub.internal.wol.MacAddress;
import com.homelabhub.internal.wol.WakeOnLanException;
import com.homelabhub.internal.wol.WakeOnLanSender;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * The wol-server API, unchanged (plan 9.5, decision D15): same paths, methods, parameters and JSON shapes.
 * No login and no confirmation here, by decision. Guarded by LegacyAccessFilter (key or allowed network, suggestion 1),
 * CrossSiteGuardFilter, InFlightGuard and AuditLog.
 *
 * Deliberate differences from wol-server (all verified against recorded responses, see contract/legacy-fixtures):
 *  - unknown paths answer 404 instead of a generic 500;
 *  - a POST /toggle body accepts "lxc" as well as "LXC" (wol-server only accepted the upper-case form);
 *  - an unreadable body or a node name that is not a host name answers 400 instead of a generic 500;
 *  - a second command for the same target while one is running answers 409.
 *
 * Deliberate differences since suggestion 1 (security, not compatibility):
 *  - GET /node/{node}/shutdown and /reboot answer 405: a link, a prefetch or an image tag must not power off a host;
 *  - /toggle only touches guests declared as proxmox-guest actions in dashboard.yaml (403 otherwise), and stops a running
 *    guest with a clean shutdown instead of a hard stop;
 *  - error details no longer carry Proxmox's own response body, and unexpected errors say only that they happened.
 */
@RestController
@ConditionalOnProperty(prefix = "hub.legacy", name = "enabled", havingValue = "true", matchIfMissing = true)
class LegacyController {

    private static final Pattern MAC_PATH = Pattern.compile("^([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})$");

    private final WakeOnLanSender wol;
    private final ProxmoxClient proxmox;
    private final AuditLog audit;
    private final InFlightGuard inFlight;
    private final ConfigStore config;

    LegacyController(WakeOnLanSender wol, ProxmoxClient proxmox, AuditLog audit, InFlightGuard inFlight, ConfigStore config) {
        this.wol = wol;
        this.proxmox = proxmox;
        this.audit = audit;
        this.inFlight = inFlight;
        this.config = config;
    }

    // ---------------------------------------------------------------- Wake-on-LAN

    @GetMapping("/wake/mac/{macAddress}")
    ResponseEntity<WolResponse> wakeGet(@PathVariable String macAddress,
                                        @RequestParam(required = false, defaultValue = "device") String target,
                                        HttpServletRequest req) {
        if (!MAC_PATH.matcher(macAddress).matches()) {
            return ResponseEntity.badRequest().body(new WolResponse(false,
                    "Invalid MAC address format. Expected: XX:XX:XX:XX:XX:XX or XX-XX-XX-XX-XX-XX"));
        }
        return wake(macAddress, target, req);
    }

    @PostMapping("/wake")
    ResponseEntity<WolResponse> wakePost(@RequestBody WakeRequest body, HttpServletRequest req) {
        return wake(body.macAddress(), body.target(), req);
    }

    private ResponseEntity<WolResponse> wake(String macText, String target, HttpServletRequest req) {
        String what = target + " (" + macText + ")";
        try {
            wol.send(MacAddress.parse(macText));
        } catch (IllegalArgumentException e) { // invalid MAC on the POST route: wol-server answered 500 with this wording
            audit(req, "wake", what, Result.failed, e.getMessage());
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(new WolResponse(false, "Failed to send WOL packet: " + e.getMessage()));
        } catch (WakeOnLanException e) {
            String cause = e.getCause() != null ? e.getCause().getMessage() : e.getMessage();
            audit(req, "wake", what, Result.failed, cause);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(new WolResponse(false,
                    "Failed to send WOL packet: Failed to send WOL packet to " + target + " (MAC: " + macText + "): " + cause));
        }
        audit(req, "wake", what, Result.ok, null);
        return ResponseEntity.ok(new WolResponse(true,
                "WOL packet sent successfully to " + target + " (MAC: " + macText + ")"));
    }

    // ---------------------------------------------------------------- Guest toggle

    @GetMapping("/toggle/{node}/{type}/{id}")
    ResponseEntity<ToggleResponse> toggleGet(@PathVariable String node, @PathVariable String type,
                                             @PathVariable Integer id, HttpServletRequest req) {
        GuestType guestType;
        try {
            guestType = GuestType.fromString(type);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(ToggleResponse.failure("Invalid parameters", e.getMessage(), null));
        }
        return toggle(node, guestType, id, req);
    }

    @PostMapping("/toggle")
    ResponseEntity<ToggleResponse> togglePost(@Valid @RequestBody ToggleRequest body, HttpServletRequest req) {
        return toggle(body.node(), body.type(), body.id(), req);
    }

    private ResponseEntity<ToggleResponse> toggle(String node, GuestType type, int id, HttpServletRequest req) {
        String label = type.apiName().toUpperCase(Locale.ROOT) + id + " on node " + node;
        if (!declared(node, type, id)) {
            audit(req, "toggle", label, Result.denied, "not declared in dashboard.yaml");
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(ToggleResponse.failure("Forbidden", "Failed to toggle " + label,
                    "Only guests declared as proxmox-guest actions in dashboard.yaml can be toggled"));
        }
        try (InFlightGuard.Handle lock = inFlight.tryAcquire("guest:" + node + ":" + type + ":" + id)) {
            if (lock == null) {
                return ResponseEntity.status(HttpStatus.CONFLICT).body(ToggleResponse.failure("Operation in progress",
                        "Failed to toggle " + label, "Another command for this guest is still running"));
            }
            try {
                GuestStatus before = proxmox.guestStatus(node, type, id);
                if (!before.canToggle()) {
                    throw new ProxmoxException(ProxmoxException.Kind.INVALID_STATE, "Cannot toggle " + type.apiName().toUpperCase(Locale.ROOT) + id
                            + " on node " + node + ": current status is '" + before.apiStatus() + "'. Can only toggle when 'running' or 'stopped'");
                }
                // A clean shutdown, never Proxmox's hard stop (suggestion 1): an open route must not be able to cut power to a guest.
                String action = before == GuestStatus.RUNNING ? "shutdown" : "start";
                proxmox.guestAction(node, type, id, action);
                GuestStatus predicted = action.equals("start") ? GuestStatus.RUNNING : GuestStatus.STOPPED;
                String message = type.apiName().toUpperCase(Locale.ROOT) + id + " on node " + node
                        + (action.equals("start") ? " started successfully" : " shut down successfully");
                audit(req, "toggle-" + action, label, Result.ok, null);
                return ResponseEntity.ok(ToggleResponse.ok(message, node, type, id, action, before, predicted));
            } catch (IllegalArgumentException e) {
                throw e; // e.g. a node name that is not a host name: 400 via the advice
            } catch (ProxmoxException e) {
                audit(req, "toggle", label, Result.failed, e.getMessage());
                return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                        .body(ToggleResponse.failure("Operation failed", "Failed to toggle " + label, e.getMessage()));
            } catch (Exception e) {
                audit(req, "toggle", label, Result.failed, e.getMessage());
                return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                        .body(ToggleResponse.failure("Operation failed", "Failed to toggle " + label, "An unexpected error occurred"));
            }
        }
    }

    /** Suggestion 1: the same guests the dashboard's own buttons may touch, nothing else the Proxmox token can reach. */
    private boolean declared(String node, GuestType type, int id) {
        DashboardConfig c = config.state().config();
        if (c == null || c.actions() == null) {
            return false;
        }
        for (DashboardConfig.ActionSpec a : c.actions()) {
            if (a instanceof DashboardConfig.GuestAction g && g.vmid() == id && g.node().equals(node)
                    && g.kind().equalsIgnoreCase(type.apiName())) {
                return true;
            }
        }
        return false;
    }

    // ---------------------------------------------------------------- Node power

    @PostMapping("/node/{node}/shutdown")
    ResponseEntity<NodeResponse> shutdown(@PathVariable String node, HttpServletRequest req) {
        return nodeCommand(node, "shutdown", "Shutdown", req);
    }

    @PostMapping("/node/{node}/reboot")
    ResponseEntity<NodeResponse> reboot(@PathVariable String node, HttpServletRequest req) {
        return nodeCommand(node, "reboot", "Reboot", req);
    }

    /** Suggestion 1: a GET must never power off a host (a link, a browser prefetch, an image tag). */
    @GetMapping({"/node/{node}/shutdown", "/node/{node}/reboot"})
    ResponseEntity<ErrorResponse> nodeCommandByGet(@PathVariable String node) {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).header("Allow", "POST")
                .body(new ErrorResponse("Method Not Allowed", "Use POST for node power commands", null));
    }

    private ResponseEntity<NodeResponse> nodeCommand(String node, String command, String noun, HttpServletRequest req) {
        try (InFlightGuard.Handle lock = inFlight.tryAcquire("node:" + node)) {
            if (lock == null) {
                return ResponseEntity.status(HttpStatus.CONFLICT).body(new NodeResponse(false, "Operation in progress", node,
                        "Another power command for this node is still running", null));
            }
            try {
                proxmox.nodeCommand(node, command);
                audit(req, "node-" + command, node, Result.ok, null);
                return ResponseEntity.ok(new NodeResponse(true, noun + " command sent to node " + node, node, null, null));
            } catch (ProxmoxException e) {
                audit(req, "node-" + command, node, Result.failed, e.getMessage());
                HttpStatus status = e.kind() == ProxmoxException.Kind.UNAUTHORIZED ? HttpStatus.FORBIDDEN : HttpStatus.INTERNAL_SERVER_ERROR;
                return ResponseEntity.status(status).body(new NodeResponse(false, "Proxmox API Error", node, e.getMessage(), null));
            } catch (IllegalArgumentException e) {
                throw e;
            } catch (Exception e) {
                audit(req, "node-" + command, node, Result.failed, e.getMessage());
                return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                        .body(new NodeResponse(false, "Internal Server Error", node, "An unexpected error occurred", null));
            }
        }
    }

    private void audit(HttpServletRequest req, String action, String target, Result result, String detail) {
        audit.record(AuditLog.Source.legacy, action, req.getMethod() + " " + target, result, detail,
                req.getRemoteAddr(), req.getHeader("User-Agent"));
    }
}
