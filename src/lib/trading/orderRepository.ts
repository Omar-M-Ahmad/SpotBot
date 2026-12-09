import { db } from "@/lib/db";
import {
  ORDER_STATUSES,
  transitionOrder,
  type OrderLifecycleState,
  type OrderStatus,
} from "./orderLifecycle";

export async function transitionStoredOrder(args: {
  orderId: string;
  nextStatus: OrderStatus;
  executedQty: number;
  averageFillPrice: number | null;
  eventType: string;
  payload?: Record<string, unknown>;
}): Promise<OrderLifecycleState> {
  return db.$transaction(async (tx) => {
    const order = await tx.orderIntent.findUnique({ where: { id: args.orderId } });
    if (!order) throw new Error("Order record was not found");
    if (!ORDER_STATUSES.includes(order.status as OrderStatus)) {
      throw new Error(`Stored order has an unknown status: ${order.status}`);
    }
    const current: OrderLifecycleState = {
      status: order.status as OrderStatus,
      originalQty: order.requestedQty,
      executedQty: order.executedQty,
      averageFillPrice: order.averageFillPrice,
    };
    const transition = transitionOrder(current, args.nextStatus, {
      executedQty: args.executedQty,
      averageFillPrice: args.averageFillPrice,
    });
    if (!transition.allowed) {
      throw new Error(transition.reason ?? "Order transition was rejected");
    }
    const updated = await tx.orderIntent.updateMany({
      where: {
        id: order.id,
        status: order.status,
        executedQty: order.executedQty,
      },
      data: {
        status: transition.state.status,
        executedQty: transition.state.executedQty,
        averageFillPrice: transition.state.averageFillPrice,
        lastExchangeUpdateAt: new Date(),
      },
    });
    if (updated.count !== 1) throw new Error("Concurrent order reconciliation conflict");
    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        fromStatus: current.status,
        toStatus: transition.state.status,
        eventType: args.eventType,
        payloadJson: JSON.stringify(args.payload ?? {
          executedQty: transition.state.executedQty,
          averageFillPrice: transition.state.averageFillPrice,
        }),
      },
    });
    return transition.state;
  });
}
