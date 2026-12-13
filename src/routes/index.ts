import { Router } from "express";
import analyticsRoutes from "./analytics.routes";
import apiKeyRoutes from "./apiKey.routes";
import authRoutes from "./auth.routes";
import deliveryRoutes from "./delivery.routes";
import eventRoutes from "./event.routes";
import testReceiverRoutes from "./testReceiver.routes";
import webhookRoutes from "./webhook.routes";

const router = Router();

router.use("/auth", authRoutes);
router.use("/api-keys", apiKeyRoutes);
router.use("/webhooks", webhookRoutes);
router.use("/events", eventRoutes);
router.use("/deliveries", deliveryRoutes);
router.use("/analytics", analyticsRoutes);
router.use("/test-receiver", testReceiverRoutes);

export default router;
