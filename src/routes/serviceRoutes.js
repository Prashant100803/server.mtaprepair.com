import express from 'express';
import RepairService from '../models/RepairService.js';
import ModelPricing from '../models/ModelPricing.js';
import { protectAdmin } from '../middleware/auth.js';

const router = express.Router();

// GET all active services (Public)
router.get('/', async (req, res) => {
  try {
    const filter = req.query.all === 'true' ? {} : { isActive: true };
    const services = await RepairService.find(filter).sort({ order: 1, name: 1 });
    res.json(services);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// GET service by ID or slug
router.get('/:idOrSlug', async (req, res) => {
  try {
    const { idOrSlug } = req.params;
    let service;
    if (idOrSlug.match(/^[0-9a-fA-F]{24}$/)) {
      service = await RepairService.findById(idOrSlug);
    } else {
      service = await RepairService.findOne({ slug: idOrSlug.toLowerCase() });
    }

    if (!service) {
      return res.status(404).json({ message: 'Repair service not found' });
    }
    res.json(service);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// CREATE service (Admin)
router.post('/', protectAdmin, async (req, res) => {
  try {
    const { name, description, icon, image, basePrice, warranty, estimatedTime, highlights, isActive, order } = req.body;

    if (!name || !description) {
      return res.status(400).json({ message: 'Name and description are required' });
    }

    const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    const existing = await RepairService.findOne({ slug });
    if (existing) {
      return res.status(400).json({ message: 'A service with this name already exists' });
    }

    const service = new RepairService({
      name,
      slug,
      description,
      icon: icon || 'Wrench',
      image: image || '',
      basePrice: Number(basePrice) || 999,
      warranty: warranty || '6 Months Warranty',
      estimatedTime: estimatedTime || '30-45 Mins',
      highlights: highlights || [],
      isActive: isActive !== undefined ? isActive : true,
      order: order || 0
    });

    await service.save();
    res.status(201).json(service);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// UPDATE service (Admin)
router.put('/:id', protectAdmin, async (req, res) => {
  try {
    const { name, description, icon, image, basePrice, warranty, estimatedTime, highlights, isActive, order } = req.body;
    const service = await RepairService.findById(req.params.id);

    if (!service) {
      return res.status(404).json({ message: 'Repair service not found' });
    }

    if (name) {
      service.name = name;
      service.slug = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    }
    if (description !== undefined) service.description = description;
    if (icon !== undefined) service.icon = icon;
    if (image !== undefined) service.image = image;
    if (basePrice !== undefined) service.basePrice = Number(basePrice);
    if (warranty !== undefined) service.warranty = warranty;
    if (estimatedTime !== undefined) service.estimatedTime = estimatedTime;
    if (highlights !== undefined) service.highlights = highlights;
    if (isActive !== undefined) service.isActive = isActive;
    if (order !== undefined) service.order = order;

    await service.save();
    res.json(service);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// DELETE service (Admin)
router.delete('/:id', protectAdmin, async (req, res) => {
  try {
    const service = await RepairService.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ message: 'Repair service not found' });
    }

    await ModelPricing.deleteMany({ serviceId: service._id });
    await service.deleteOne();

    res.json({ message: 'Repair service and related pricing removed successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
