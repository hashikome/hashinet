import { Module } from "@nestjs/common";
import { AnalyticsController, PaymentsReceivedController } from "./analytics.controller.js";
import { AnalyticsService } from "./analytics.service.js";
import { ReliabilityReports } from "./reliability.js";
import { AnalyticsReports } from "./reports.js";

@Module({
  controllers: [AnalyticsController, PaymentsReceivedController],
  providers: [AnalyticsService, AnalyticsReports, ReliabilityReports],
})
export class AnalyticsModule {}
