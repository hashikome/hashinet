import { Module } from "@nestjs/common";
import { LifecycleController } from "./lifecycle.controller.js";
import { LifecycleService } from "./lifecycle.service.js";

/** A person's lifecycle (ADR-0020): Leave and Cancel, Deactivate and Reactivate. */
@Module({
  controllers: [LifecycleController],
  providers: [LifecycleService],
  exports: [LifecycleService],
})
export class LifecycleModule {}
