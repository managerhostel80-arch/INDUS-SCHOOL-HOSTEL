const mongoose = require('mongoose');

const maintenanceRequestSchema = new mongoose.Schema({
  requestId: { type: String, required: true, unique: true },
  categoryGroup: { type: String, enum: ['School', 'Hostel'], default: 'Hostel' },
  category: { type: String, required: true },
  location: { type: String, required: true },
  problemDescription: { type: String, default: '' },
  reportedByName: { type: String, default: '' },
  reportedByMobile: { type: String, default: '' },
  reportedAt: { type: Date }, 
  urgencyLevel: {
    type: String,
    enum: ['Medium', 'High', 'Urgent'],
    default: 'Medium'
  },
  assignedName: { type: String, default: '' },
  assignedMobile: { type: String, default: '' },
  status: { type: String, enum: ['New', 'Accepted', 'In Progress', 'Completed'], default: 'New' },
  photo: { type: String, default: '' },
  video: { type: String, default: '' },
  progressVideo: { type: String, default: '' },
  completionPhoto: { type: String, default: '' },
  completionVideo: { type: String, default: '' },
  remarks: { type: String, default: '' },
  completedAt: { type: Date }
}, { timestamps: true });

maintenanceRequestSchema.index({ createdAt: -1 });

module.exports = mongoose.model('MaintenanceRequest', maintenanceRequestSchema);