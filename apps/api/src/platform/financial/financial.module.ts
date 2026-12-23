import { Module } from "@nestjs/common";
import { PlatformFinancialController } from "./financial.controller.js";
import { PlatformFinancialService } from "./financial.service.js";

/** HashiNet's own books: Reports › Financial for the platform. */
@Module({ controllers: [PlatformFinancialController], providers: [PlatformFinancialService] })
export class PlatformFinancialModule {}
