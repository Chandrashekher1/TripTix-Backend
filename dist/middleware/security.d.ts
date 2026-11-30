import { Request, Response, NextFunction } from 'express';
/** Escape special regex characters to prevent ReDoS */
export declare function escapeRegex(str: string): string;
/** Strip/escape HTML to prevent XSS in email templates */
export declare function escapeHtml(unsafe: string): string;
/** Add security headers */
export declare function securityHeaders(): (_req: Request, res: Response, next: NextFunction) => void;
/** Sanitize string fields in req.body */
export declare function sanitizeInput(): (req: Request, _res: Response, next: NextFunction) => void;
//# sourceMappingURL=security.d.ts.map