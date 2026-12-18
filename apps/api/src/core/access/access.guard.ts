import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { AuditLog } from "../audit/audit-log.js";
import { PrismaService } from "../database/prisma.service.js";
import { apiError } from "../http/error-envelope.js";
import { enrichWideEvent } from "../observability/wide-event.js";
import { type Action, allows, needsProtectedSession, pausedWhileReadOnly } from "./policy.js";
import type { Principal } from "./principal.js";
import {
  personFromSession,
  principalFromSession,
  type SignedInPerson,
} from "./principal-from-session.js";

const PUBLIC = Symbol("public");
const ACTION = Symbol("action");
const ACCOUNT = Symbol("account");
const SIGNED_IN = Symbol("signedIn");

/** Reachable without signing in. Everything else needs a signed-in person with a membership. */
export const Public = () => SetMetadata(PUBLIC, true);
/** The action this route takes; the policy says which roles may (ADR-0011, 8). */
export const Can = (action: Action) => SetMetadata(ACTION, action);
/** Part of Account and security: reachable by a session that may do nothing else yet. */
export const AccountRoute = () => SetMetadata(ACCOUNT, true);
/** Reachable by anyone signed in, with or without a membership yet: accepting an invitation. */
export const SignedInRoute = () => SetMetadata(SIGNED_IN, true);

/** The action a route takes, as the audit log names a refusal of it. */
export function routeActionOf(reflector: Reflector, context: ExecutionContext): string {
  const targets = [context.getHandler(), context.getClass()];
  if (reflector.getAllAndOverride<boolean>(ACCOUNT, targets) === true) return "account";
  return reflector.getAllAndOverride<Action | undefined>(ACTION, targets) ?? "route";
}

type PrincipalRequest = Request & { principal?: Principal; person?: SignedInPerson };

const SIGN_IN_REQUIRED = apiError("SIGN_IN_REQUIRED", "Sign in to continue.");

export const CurrentPrincipal = createParamDecorator(
  (_: unknown, context: ExecutionContext): Principal => {
    const principal = context.switchToHttp().getRequest<PrincipalRequest>().principal;
    if (!principal) throw new UnauthorizedException(SIGN_IN_REQUIRED);
    return principal;
  },
);

export const CurrentPerson = createParamDecorator(
  (_: unknown, context: ExecutionContext): SignedInPerson => {
    const person = context.switchToHttp().getRequest<PrincipalRequest>().person;
    if (!person) throw new UnauthorizedException(SIGN_IN_REQUIRED);
    return person;
  },
);

/**
 * The global guard: default deny. A route is public only when it says so; otherwise the session
 * must belong to a person with an active membership, read on every request so a removal takes
 * effect at once. The session acts as one membership (ADR-0011, 7). A session that may only
 * protect its sign-in reaches only Account and security; a route with an action needs a role the
 * policy allows; and making something sellable needs a protected session (ADR-0011, 9).
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
  ) {}

  /** Refuses, and records the refusal as the route's action, denied (ADR-0012). */
  private async refuse(
    principal: Principal,
    action: string,
    body: ReturnType<typeof apiError>,
  ): Promise<never> {
    await this.audit.denied(principal, action, body.message);
    throw new ForbiddenException(body);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets) === true) return true;

    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    if (this.reflector.getAllAndOverride<boolean>(SIGNED_IN, targets) === true) {
      const person = await personFromSession(this.db, request.headers.cookie ?? null);
      if (!person) throw new UnauthorizedException(SIGN_IN_REQUIRED);
      request.person = person;
      return true;
    }
    const principal = await principalFromSession(this.db, request.headers.cookie ?? null);
    if (!principal) throw new UnauthorizedException(SIGN_IN_REQUIRED);
    request.principal = principal;
    enrichWideEvent({ "membership.id": principal.membershipId, "membership.role": principal.role });

    if (this.reflector.getAllAndOverride<boolean>(ACCOUNT, targets) === true) return true;
    const action = this.reflector.getAllAndOverride<Action | undefined>(ACTION, targets);
    // A route without an action is refused to everyone; its refusal is named for the route.
    const named = action ?? `route.${request.method.toLowerCase()}`;
    if (principal.closed) {
      await this.refuse(
        principal,
        named,
        apiError(
          "BUSINESS_CLOSED",
          "This business is closed. Its team reaches only Account and security.",
        ),
      );
    }
    if (principal.access === "account") {
      await this.refuse(
        principal,
        named,
        apiError(
          "PROTECTION_REQUIRED",
          "Protect your sign-in in Account and security to continue.",
        ),
      );
    }
    if (action === undefined || !allows(principal.role, action)) {
      // Default deny: a signed-in route either names its action or belongs to Account and
      // security.
      await this.refuse(principal, named, apiError("FORBIDDEN", "You do not have access to this."));
    }
    if (action !== undefined && principal.access === "setup" && needsProtectedSession(action)) {
      await this.refuse(
        principal,
        action,
        apiError("PROTECTION_REQUIRED", "Protect your sign-in before you sell or serve."),
      );
    }
    if (action !== undefined && principal.pause !== null && pausedWhileReadOnly(action)) {
      await this.refuse(
        principal,
        action,
        apiError(
          "SELLING_PAUSED",
          principal.pause === "overdue"
            ? "Selling is paused until the bill to HashiNet is paid. Vouchers already sold keep working."
            : "HashiNet's team has paused selling for this business. Vouchers already sold keep working.",
        ),
      );
    }
    return true;
  }
}
