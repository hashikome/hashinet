import { Module } from "@nestjs/common";
import { CostsController } from "./costs.controller.js";
import { CostsService } from "./costs.service.js";

/** The platform's Costs: what running HashiNet costs. */
@Module({ controllers: [CostsController], providers: [CostsService] })
export class CostsModule {}
