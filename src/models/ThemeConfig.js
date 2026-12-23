import mongoose from 'mongoose';

// Festival & theme settings: one document (key "site"). `draft` is what the admin is editing,
// `published` is what visitors see. Both are validated by services/themeEngine.js sanitizeConfig()
// before they are saved, so they are stored as plain objects.
const themeConfigSchema = new mongoose.Schema({
  key: { type: String, default: 'site', unique: true },
  draft: { type: mongoose.Schema.Types.Mixed, default: null },
  published: { type: mongoose.Schema.Types.Mixed, default: null },
  draftUpdatedAt: { type: Date, default: null },
  draftUpdatedBy: { type: String, default: '' },
  publishedAt: { type: Date, default: null },
  publishedBy: { type: String, default: '' },
  version: { type: Number, default: 0 }
}, { timestamps: true, minimize: false });

export default mongoose.model('ThemeConfig', themeConfigSchema);
