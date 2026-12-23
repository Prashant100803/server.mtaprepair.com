import express from 'express';
import ModelPricing from '../models/ModelPricing.js';
import DeviceModel from '../models/DeviceModel.js';
import RepairService from '../models/RepairService.js';
import { protectAdmin } from '../middleware/auth.js';

const router = express.Router();

// GET all pricing configured for a specific model (Public)
router.get('/model/:modelId', async (req, res) => {
  try {
    const { modelId } = req.params;
    const model = await DeviceModel.findById(modelId).populate('brandId');
    if (!model) {
      return res.status(404).json({ message: 'Model not found' });
    }

    // Get all active services
    const services = await RepairService.find({ isActive: true }).sort({ order: 1 });
    // Get all custom pricings for this model
    const pricings = await ModelPricing.find({ modelId }).populate('serviceId');

    // Combine custom pricing with base services so every service has a clear price
    const result = services.map(srv => {
      const custom = pricings.find(p => p.serviceId && p.serviceId._id.toString() === srv._id.toString());
      if (custom) {
        return {
          serviceId: srv._id,
          name: srv.name,
          slug: srv.slug,
          description: srv.description,
          icon: srv.icon,
          price: custom.price,
          originalPrice: custom.originalPrice || Math.round(custom.price * 1.25),
          discountPercent: custom.discountPercent || (custom.originalPrice ? Math.round(((custom.originalPrice - custom.price)/custom.originalPrice)*100) : 15),
          warranty: custom.warranty || srv.warranty,
          turnaroundTime: custom.turnaroundTime || srv.estimatedTime,
          isAvailable: custom.isAvailable !== false,
          notes: custom.notes || '',
          isCustom: true
        };
      }

      // Default fallback dynamically calculated based on basePrice
      const base = srv.basePrice || 999;
      return {
        serviceId: srv._id,
        name: srv.name,
        slug: srv.slug,
        description: srv.description,
        icon: srv.icon,
        price: base,
        originalPrice: Math.round(base * 1.25),
        discountPercent: 20,
        warranty: srv.warranty || '6 Months Warranty',
        turnaroundTime: srv.estimatedTime || '30-45 Mins',
        isAvailable: true,
        notes: '',
        isCustom: false
      };
    });

    res.json({
      model,
      services: result
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// GET specific price for model + service
router.get('/quote', async (req, res) => {
  try {
    const { modelId, serviceId } = req.query;
    if (!modelId || !serviceId) {
      return res.status(400).json({ message: 'Both modelId and serviceId are required' });
    }

    const custom = await ModelPricing.findOne({ modelId, serviceId })
      .populate('modelId')
      .populate('serviceId');

    if (custom) {
      return res.json({
        price: custom.price,
        originalPrice: custom.originalPrice,
        discountPercent: custom.discountPercent,
        warranty: custom.warranty,
        turnaroundTime: custom.turnaroundTime,
        isAvailable: custom.isAvailable,
        model: custom.modelId,
        service: custom.serviceId
      });
    }

    const srv = await RepairService.findById(serviceId);
    const mdl = await DeviceModel.findById(modelId);
    if (!srv || !mdl) {
      return res.status(404).json({ message: 'Model or service not found' });
    }

    res.json({
      price: srv.basePrice,
      originalPrice: Math.round(srv.basePrice * 1.25),
      discountPercent: 20,
      warranty: srv.warranty,
      turnaroundTime: srv.estimatedTime,
      isAvailable: true,
      model: mdl,
      service: srv
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ADMIN: Upsert / Save Pricing for Model + Service
router.post('/upsert', protectAdmin, async (req, res) => {
  try {
    const { modelId, serviceId, price, originalPrice, discountPercent, warranty, turnaroundTime, isAvailable, notes } = req.body;

    if (!modelId || !serviceId || price === undefined) {
      return res.status(400).json({ message: 'Model, service, and price are required' });
    }

    let pricing = await ModelPricing.findOne({ modelId, serviceId });
    if (pricing) {
      pricing.price = Number(price);
      if (originalPrice !== undefined) pricing.originalPrice = Number(originalPrice);
      if (discountPercent !== undefined) pricing.discountPercent = Number(discountPercent);
      if (warranty !== undefined) pricing.warranty = warranty;
      if (turnaroundTime !== undefined) pricing.turnaroundTime = turnaroundTime;
      if (isAvailable !== undefined) pricing.isAvailable = isAvailable;
      if (notes !== undefined) pricing.notes = notes;
      await pricing.save();
    } else {
      pricing = new ModelPricing({
        modelId,
        serviceId,
        price: Number(price),
        originalPrice: Number(originalPrice) || Math.round(Number(price) * 1.25),
        discountPercent: Number(discountPercent) || 0,
        warranty: warranty || '6 Months Assured',
        turnaroundTime: turnaroundTime || '30-45 Mins',
        isAvailable: isAvailable !== undefined ? isAvailable : true,
        notes: notes || ''
      });
      await pricing.save();
    }

    res.json({ message: 'Pricing saved successfully', pricing });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ADMIN: Batch update pricing for a model
router.post('/batch-model', protectAdmin, async (req, res) => {
  try {
    const { modelId, prices } = req.body; // prices is array: [{ serviceId, price, originalPrice, warranty, turnaroundTime, isAvailable }]
    if (!modelId || !Array.isArray(prices)) {
      return res.status(400).json({ message: 'modelId and prices array are required' });
    }

    const ops = prices.map(p => ({
      updateOne: {
        filter: { modelId, serviceId: p.serviceId },
        update: {
          $set: {
            price: Number(p.price),
            originalPrice: Number(p.originalPrice) || 0,
            discountPercent: Number(p.discountPercent) || 0,
            warranty: p.warranty || '6 Months Assured',
            turnaroundTime: p.turnaroundTime || '30-45 Mins',
            isAvailable: p.isAvailable !== false,
            notes: p.notes || ''
          }
        },
        upsert: true
      }
    }));

    if (ops.length > 0) {
      await ModelPricing.bulkWrite(ops);
    }

    res.json({ message: 'Pricing updated successfully for model' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
