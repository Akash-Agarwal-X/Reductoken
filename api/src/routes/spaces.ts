import { Router } from "express";
import {
  createSpace,
  getSpace,
  listSpaces,
  addMember,
  removeMember,
  getTokenUsage,
} from "../services/spaces";
import { requireKey, requireRole } from "../middleware/requireKey";
import { invalidateKeyCache } from "../middleware/requireKey";
import { db } from "../db/postgres";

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

// Add member (requires auth — admin or member role)
spacesRouter.post("/:spaceId/members", requireRole("admin", "member"), async (req, res) => {
  const { name, role } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });
  try {
    const member = await addMember({
      spaceId: req.params.spaceId as string,
      name,
      role: role || "member",
    });
    res.json(member);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Remove member (admin only)
spacesRouter.delete("/:spaceId/members/:memberId", requireRole("admin"), async (req, res) => {
  try {
    const result = await removeMember(req.params.spaceId as string, parseInt(req.params.memberId as string));
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete a space and all its members
spacesRouter.delete("/:spaceId", async (req, res) => {
  const spaceId = req.params.spaceId as string;
  try {
    await db.query(`DELETE FROM rt_space_members WHERE space_id = $1`, [spaceId]);
    await db.query(`DELETE FROM rt_token_log WHERE space_id = $1`, [spaceId]);
    const { rowCount } = await db.query(`DELETE FROM rt_spaces WHERE space_id = $1`, [spaceId]);
    if ((rowCount ?? 0) === 0) return res.status(404).json({ error: "space not found" });
    invalidateKeyCache();
    res.json({ deleted: true, spaceId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Token usage for a space (requires auth)
spacesRouter.get("/:spaceId/usage", requireKey, async (req, res) => {
  try {
    const usage = await getTokenUsage(req.params.spaceId as string);
    res.json(usage);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
