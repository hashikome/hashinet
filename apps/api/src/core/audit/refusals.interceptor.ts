import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { catchError, from, mergeMap, type Observable, throwError } from "rxjs";
import { routeActionOf } from "../access/access.guard.js";
import type { Principal } from "../access/principal.js";
import { AuditLog } from "./audit-log.js";

/**
 * Records a refusal a service makes after the access guard let the request through (someone above
 * you already invited this person; a role you can't give): every refusal is in the audit log, as
 * the route's action denied (ADR-0012). The guard records its own refusals; this never changes the
 * answer.
 */
@Injectable()
export class RefusalsInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditLog,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        const principal = context
          .switchToHttp()
          .getRequest<Request & { principal?: Principal }>().principal;
        if (
          !principal ||
          !(error instanceof HttpException) ||
          error.getStatus() !== HttpStatus.FORBIDDEN
        ) {
          return throwError(() => error);
        }
        const body = error.getResponse();
        const reason =
          typeof body === "object" && body !== null && "message" in body
            ? String(body.message)
            : error.message;
        return from(
          this.audit.denied(principal, routeActionOf(this.reflector, context), reason),
        ).pipe(mergeMap(() => throwError(() => error)));
      }),
    );
  }
}
