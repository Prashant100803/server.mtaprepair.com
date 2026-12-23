import mongoose from 'mongoose';

const contactInquirySchema = new mongoose.Schema({
  name: { 
    type: String, 
    required: [true, 'Full name is required'], 
    trim: true,
    minlength: [2, 'Name must be at least 2 characters']
  },
  email: { 
    type: String, 
    required: [true, 'Email address is required'], 
    trim: true,
    lowercase: true,
    validate: {
      validator: function(v) {
        if (!v || v.includes('..')) return false;
        return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/.test(v);
      },
      message: 'Please enter a valid email address.'
    }
  },
  phone: { 
    type: String, 
    required: [true, 'Phone number is required'], 
    trim: true,
    match: [/^[6-9]\d{9}$/, 'Please enter a valid 10-digit mobile number.']
  },
  subject: { type: String, default: 'General Inquiry', trim: true },
  message: { type: String, required: true },
  status: {
    type: String,
    enum: ['New', 'In Review', 'Resolved'],
    default: 'New'
  }
}, { timestamps: true });

// Used by the contact form's per-sender duplicate / daily-cap checks
contactInquirySchema.index({ email: 1, createdAt: -1 });
contactInquirySchema.index({ phone: 1, createdAt: -1 });

export default mongoose.model('ContactInquiry', contactInquirySchema);
