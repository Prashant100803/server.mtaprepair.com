import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema({
  action: { 
    type: String, 
    required: true,
    index: true 
  },
  entityType: { 
    type: String, 
    enum: ['Booking', 'Technician', 'User', 'System', 'Location'],
    default: 'Booking' 
  },
  entityId: { 
    type: String, 
    required: true,
    index: true 
  },
  performedBy: { 
    type: String, 
    default: 'System' 
  },
  role: { 
    type: String, 
    enum: ['Admin', 'Technician', 'Customer', 'System'],
    default: 'System' 
  },
  details: { 
    type: mongoose.Schema.Types.Mixed, 
    default: {} 
  },
  ipAddress: { 
    type: String, 
    default: '' 
  },
  timestamp: { 
    type: Date, 
    default: Date.now,
    index: true 
  }
}, { timestamps: true });

export default mongoose.model('AuditLog', auditLogSchema);
