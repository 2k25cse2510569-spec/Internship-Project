const mongoose = require("mongoose");

/**
 * Sample tenant-scoped resource stored strictly inside each tenant's isolated MongoDB database.
 * Notice: NO tenantId column is required for isolation because the entire database is
 * segregated per tenant (Database-per-Tenant architecture).
 */
const workspaceItemSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },
    status: {
      type: String,
      enum: ["open", "in_progress", "done"],
      default: "open",
    },
    createdBy: {
      type: String,
      trim: true,
      default: "system",
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

module.exports = {
  workspaceItemSchema,
  MODEL_NAME: "WorkspaceItem",
};
