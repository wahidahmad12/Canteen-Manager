import type { Express, RequestHandler } from "express";
import type { FlashMessage } from "@shared/schema";

type FlashMessageInput = {
  title: string;
  message: string;
  type: string;
  expiresAt: string | null;
  isActive: boolean;
  createdBy: string;
};

type FlashMessageStorage = {
  getFlashMessages(activeOnly: boolean): Promise<FlashMessage[]>;
  createFlashMessage(data: FlashMessageInput): Promise<FlashMessage>;
  updateFlashMessage(id: number, data: { isActive: boolean }): Promise<FlashMessage | undefined>;
  deleteFlashMessage(id: number): Promise<void>;
};

export function registerFlashMessageRoutes(
  app: Express,
  requireAuth: RequestHandler,
  requireAdmin: RequestHandler,
  storage: FlashMessageStorage,
) {
  app.get("/api/flash-messages", requireAuth, async (req, res) => {
    try {
      res.json(await storage.getFlashMessages(req.query.active === "true"));
    } catch (error) {
      console.error("Failed to load flash messages:", error);
      res.status(500).json({ message: "Failed to load announcements" });
    }
  });

  app.post("/api/flash-messages", requireAdmin, async (req, res) => {
    try {
      const { title, message, type, expiresAt, isActive } = req.body;
      if (typeof title !== "string" || !title.trim() || typeof message !== "string" || !message.trim()) {
        return res.status(400).json({ message: "Title and message are required" });
      }
      if (title.trim().length > 200) return res.status(400).json({ message: "Title must be at most 200 characters" });
      if (expiresAt != null && expiresAt !== "") {
        if (typeof expiresAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
          return res.status(400).json({ message: "Invalid expiry date" });
        }
        const date = new Date(`${expiresAt}T00:00:00Z`);
        if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== expiresAt) {
          return res.status(400).json({ message: "Invalid expiry date" });
        }
      }
      const saved = await storage.createFlashMessage({
        title: title.trim(),
        message: message.trim(),
        type: ["info", "warning", "success", "error"].includes(type) ? type : "info",
        expiresAt: expiresAt || null,
        isActive: isActive !== false,
        createdBy: req.session.displayName || req.session.username || "Admin",
      });
      res.status(201).json(saved);
    } catch (error) {
      console.error("Failed to create flash message:", error);
      res.status(500).json({ message: "Failed to save announcement" });
    }
  });

  app.patch("/api/flash-messages/:id", requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid flash message id" });
      if (typeof req.body.isActive !== "boolean") return res.status(400).json({ message: "isActive must be true or false" });
      const updated = await storage.updateFlashMessage(id, { isActive: req.body.isActive });
      if (!updated) return res.status(404).json({ message: "Flash message not found" });
      res.json(updated);
    } catch (error) {
      console.error("Failed to update flash message:", error);
      res.status(500).json({ message: "Failed to update announcement" });
    }
  });

  app.delete("/api/flash-messages/:id", requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid flash message id" });
      await storage.deleteFlashMessage(id);
      res.status(204).send();
    } catch (error) {
      console.error("Failed to delete flash message:", error);
      res.status(500).json({ message: "Failed to delete announcement" });
    }
  });
}
