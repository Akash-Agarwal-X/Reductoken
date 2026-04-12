import { Router } from "express";
import {
  createSpace,
  getSpace,
  listSpaces,
  addMember,
  removeMember,
  getTokenUsage,
} from "../services/spaces";

export const spacesRouter = Router();

// Create a space
spacesRouter.post("/", async (req, res) => {
  const { name, created_by } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });
  try {
    const space = await createSpace({ name, createdBy: created_by || "admin" });
    res.json(space);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List all spaces
spacesRouter.get("/", async (_req, res) => {
  try {
    const spaces = await listSpaces();
    res.json({ spaces });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get space details (members, volumes)
spacesRouter.get("/:spaceId", async (req, res) => {
  try {
    const space = await getSpace(req.params.spaceId);
    if (!space) return res.status(404).json({ error: "space not found" });
    res.json(space);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Add member
spacesRouter.post("/:spaceId/members", async (req, res) => {
  const { name, role } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });
  try {
    const member = await addMember({
      spaceId: req.params.spaceId,
      name,
      role: role || "member",
    });
    res.json(member);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Remove member
spacesRouter.delete("/:spaceId/members/:memberId", async (req, res) => {
  try {
    const result = await removeMember(req.params.spaceId, parseInt(req.params.memberId));
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Token usage for a space
spacesRouter.get("/:spaceId/usage", async (req, res) => {
  try {
    const usage = await getTokenUsage(req.params.spaceId);
    res.json(usage);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
