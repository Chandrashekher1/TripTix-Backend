"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeRegex = escapeRegex;
exports.escapeHtml = escapeHtml;
exports.securityHeaders = securityHeaders;
exports.sanitizeInput = sanitizeInput;
/** Escape special regex characters to prevent ReDoS */
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** Strip/escape HTML to prevent XSS in email templates */
function escapeHtml(unsafe) {
    return unsafe
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
/** Add security headers */
function securityHeaders() {
    return (_req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('X-XSS-Protection', '1; mode=block');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        next();
    };
}
/** Sanitize string fields in req.body */
function sanitizeInput() {
    return (req, _res, next) => {
        if (req.body && typeof req.body === 'object') {
            for (const key of Object.keys(req.body)) {
                if (typeof req.body[key] === 'string') {
                    req.body[key] = req.body[key].trim();
                }
            }
        }
        next();
    };
}
//# sourceMappingURL=security.js.map