-- Service access restored by a void or a credit note, not by money (ADR-0013, 6).
ALTER TYPE "service_access_reason" ADD VALUE 'bill_corrected' AFTER 'payment_received';
