import { Module } from "@nestjs/common";
import { MeController } from "./me.controller.js";
import { SignInSettingsController } from "./sign-in-settings.controller.js";
import { SignInSettings } from "./sign-in-settings.service.js";

/** A person's own account: who they are, their workspaces, and Settings › Sign-in and security. */
@Module({ controllers: [MeController, SignInSettingsController], providers: [SignInSettings] })
export class AccountModule {}
