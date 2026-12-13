import { Request, Response, NextFunction } from "express";
import { testReceiverService } from "../services/testReceiver.service";
import { asyncHandler } from "../utils/asyncHandler";

async function receiveHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const endpointId = req.params.endpointId;
    if (!endpointId) {
      res.status(400).json({ error: "endpointId is required" });
      return;
    }
    const rawBody = JSON.stringify(req.body);

    const result = await testReceiverService.receiveTestWebhook(
      endpointId,
      req.body,
      req.headers,
      rawBody
    );

    res.status(200).json({
      received: true,
      delivery_id: result.deliveryId,
      signature_valid: result.signatureValid,
    });
  } catch (err) {
    next(err);
  }
}

async function streamHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const endpointId = req.params.endpointId;
    if (!endpointId) {
      res.status(400).json({ error: "endpointId is required" });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const initial = await testReceiverService.getTestDeliveries(endpointId, 20);
    res.write("data: " + JSON.stringify({ type: "initial", data: initial }) + "\n\n");

    const interval = setInterval(async () => {
      const deliveries = await testReceiverService.getTestDeliveries(endpointId, 20);
      res.write("data: " + JSON.stringify({ type: "update", data: deliveries }) + "\n\n");
    }, 2000);

    req.on("close", () => {
      clearInterval(interval);
    });
  } catch (err) {
    next(err);
  }
}

export const testReceiverController = {
  receive: asyncHandler(receiveHandler),
  stream: asyncHandler(streamHandler),
};
