import express from 'express';
import DeviceModel from '../models/DeviceModel.js';
import Brand from '../models/Brand.js';
import ModelPricing from '../models/ModelPricing.js';
import { protectAdmin } from '../middleware/auth.js';

const router = express.Router();

// GET models by brand ID or slug (Public)
router.get('/brand/:brandIdentifier', async (req, res) => {
  try {
    const { brandIdentifier } = req.params;
    let brand;
    if (brandIdentifier.match(/^[0-9a-fA-F]{24}$/)) {
      brand = await Brand.findById(brandIdentifier);
    } else {
      brand = await Brand.findOne({ slug: brandIdentifier.toLowerCase() });
    }

    if (!brand) {
      return res.status(404).json({ message: 'Brand not found' });
    }

    const filter = { brandId: brand._id };
    if (req.query.all !== 'true') {
      filter.isActive = true;
    }

    const models = await DeviceModel.find(filter).sort({ order: 1, name: 1 });
    res.json({
      brand,
      models
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// GET all models (with search, pagination or brand filter)
router.get('/', async (req, res) => {
  try {
    const { brandId, search, all } = req.query;
    const filter = {};

    if (all !== 'true') {
      filter.isActive = true;
    }

    if (brandId) {
      filter.brandId = brandId;
    }

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { brandName: { $regex: search, $options: 'i' } },
        { series: { $regex: search, $options: 'i' } }
      ];
    }

    const models = await DeviceModel.find(filter)
      .populate('brandId', 'name slug logo')
      .sort({ brandName: 1, order: 1, name: 1 });

    res.json(models);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// GET model by ID or slug
router.get('/:idOrSlug', async (req, res) => {
  try {
    const { idOrSlug } = req.params;
    let model;
    if (idOrSlug.match(/^[0-9a-fA-F]{24}$/)) {
      model = await DeviceModel.findById(idOrSlug).populate('brandId', 'name slug logo');
    } else {
      model = await DeviceModel.findOne({ slug: idOrSlug.toLowerCase() }).populate('brandId', 'name slug logo');
    }

    if (!model) {
      return res.status(404).json({ message: 'Device model not found' });
    }

    res.json(model);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// CREATE model (Admin)
router.post('/', protectAdmin, async (req, res) => {
  try {
    const { name, brandId, image, releaseYear, series, isActive, featured, order } = req.body;
    
    if (!name || !brandId) {
      return res.status(400).json({ message: 'Name and brand are required' });
    }

    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ message: 'Associated brand not found' });
    }

    const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    const existing = await DeviceModel.findOne({ brandId, slug });
    if (existing) {
      return res.status(400).json({ message: 'This model already exists under this brand' });
    }

    const model = new DeviceModel({
      name,
      slug,
      brandId: brand._id,
      brandName: brand.name,
      image: image || '',
      releaseYear: releaseYear || new Date().getFullYear(),
      series: series || '',
      isActive: isActive !== undefined ? isActive : true,
      featured: !!featured,
      order: order || 0
    });

    await model.save();
    res.status(201).json(model);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// UPDATE model (Admin)
router.put('/:id', protectAdmin, async (req, res) => {
  try {
    const { name, brandId, image, releaseYear, series, isActive, featured, order } = req.body;
    const model = await DeviceModel.findById(req.params.id);

    if (!model) {
      return res.status(404).json({ message: 'Device model not found' });
    }

    if (brandId && brandId !== model.brandId.toString()) {
      const brand = await Brand.findById(brandId);
      if (!brand) return res.status(404).json({ message: 'Brand not found' });
      model.brandId = brand._id;
      model.brandName = brand.name;
    }

    if (name) {
      model.name = name;
      model.slug = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    }
    if (image !== undefined) model.image = image;
    if (releaseYear !== undefined) model.releaseYear = releaseYear;
    if (series !== undefined) model.series = series;
    if (isActive !== undefined) model.isActive = isActive;
    if (featured !== undefined) model.featured = featured;
    if (order !== undefined) model.order = order;

    await model.save();
    res.json(model);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// DELETE model (Admin)
router.delete('/:id', protectAdmin, async (req, res) => {
  try {
    const model = await DeviceModel.findById(req.params.id);
    if (!model) {
      return res.status(404).json({ message: 'Model not found' });
    }

    // Clean up related pricing records
    await ModelPricing.deleteMany({ modelId: model._id });
    await model.deleteOne();

    res.json({ message: 'Model and its pricing configurations deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
