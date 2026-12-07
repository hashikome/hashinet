import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { PrismaService } from "../database/prisma.service.js";
import { AuditController } from "./audit.controller.js";
import { AuditLog } from "./audit-log.js";
import { RefusalsInterceptor } from "./refusals.interceptor.js";

/** The audit log (ADR-0012): one writer for every module, the page that reads it, and every refusal. */
@Global()
@Module({
  controllers: [AuditController],
  providers: [
    {
      provide: AuditLog,
      inject: [PrismaService],
      useFactory: (db: PrismaService) => new AuditLog(db),
    },
    { provide: APP_INTERCEPTOR, useClass: RefusalsInterceptor },
  ],
  exports: [AuditLog],
})
export class AuditModule {}
