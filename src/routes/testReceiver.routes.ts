import { Router, RequestHandler } from "express";
import { testReceiverController } from "../controllers/testReceiver.controller";

const router = Router();

router.post("/:endpointId", testReceiverController.receive as RequestHandler);
router.get("/:endpointId/stream", testReceiverController.stream as RequestHandler);

export default router;
