import mongoose from 'mongoose';

const technicianLocationSchema = new mongoose.Schema({
  technicianId: { 
    type: String, 
    required: true,
    index: true 
  },
  bookingId: { 
    type: String, 
    required: true,
    index: true 
  },
  latitude: { 
    type: Number, 
    required: true 
  },
  longitude: { 
    type: Number, 
    required: true 
  },
  accuracy: { 
    type: Number, 
    default: 0 
  },
  speed: { 
    type: Number, 
    default: 0 
  },
  heading: { 
    type: Number, 
    default: 0 
  },
  recordedAt: { 
    type: Date, 
    default: Date.now,
    index: true 
  }
}, { timestamps: true });

export default mongoose.model('TechnicianLocation', technicianLocationSchema);
