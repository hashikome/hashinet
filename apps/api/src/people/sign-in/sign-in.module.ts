import { Module } from "@nestjs/common";
import { InvitationsModule } from "../invitations/invitations.module.js";
import { SignInController } from "./sign-in.controller.js";
import { SignIn } from "./sign-in.service.js";

/** Signing in through auth's sign-in service, into HashiNet's own session (ADR-0019). */
@Module({
  imports: [InvitationsModule],
  controllers: [SignInController],
  providers: [SignIn],
  exports: [SignIn],
})
export class SignInModule {}
