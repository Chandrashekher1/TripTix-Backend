import { IPayment } from '../models/payment';
export declare function reconcilePayment(payment: IPayment): Promise<void>;
export declare function startPaymentReconciliationWorker(intervalMs?: number): () => void;
//# sourceMappingURL=paymentReconciliationWorker.d.ts.map