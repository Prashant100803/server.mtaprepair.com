import express from 'express';
import Brand from '../models/Brand.js';
import DeviceModel from '../models/DeviceModel.js';
import { protectAdmin } from '../middleware/auth.js';

const router = express.Router();

// GET all active brands (Public)
router.get('/', async (req, res) => {
  try {
    const filter = req.query.all === 'true' ? {} : { isActive: true };
    const brands = await Brand.find(filter).sort({ order: 1, name: 1 });
    res.json(brands);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// GET brand by slug or id
router.get('/:idOrSlug', async (req, res) => {
  try {
    const { idOrSlug } = req.params;
    let brand;
    if (idOrSlug.match(/^[0-9a-fA-F]{24}$/)) {
      brand = await Brand.findById(idOrSlug);
    } else {
      brand = await Brand.findOne({ slug: idOrSlug.toLowerCase() });
    }

    if (!brand) {
      return res.status(404).json({ message: 'Brand not found' });
    }
    res.json(brand);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// CREATE brand (Admin)
router.post('/', protectAdmin, async (req, res) => {
  try {
    const { name, logo, description, order, isActive, popular } = req.body;
    if (!name) {
      return res.status(400).json({ message: 'Brand name is required' });
    }

    const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    const existing = await Brand.findOne({ slug });
    if (existing) {
      return res.status(400).json({ message: 'A brand with this name already exists' });
    }

    const brand = new Brand({
      name,
      slug,
      logo: logo || '',
      description: description || '',
      order: order || 0,
      isActive: isActive !== undefined ? isActive : true,
      popular: !!popular
    });

    await brand.save();
    res.status(201).json(brand);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// UPDATE brand (Admin)
router.put('/:id', protectAdmin, async (req, res) => {
  try {
    const { name, logo, description, order, isActive, popular } = req.body;
    const brand = await Brand.findById(req.params.id);

    if (!brand) {
      return res.status(404).json({ message: 'Brand not found' });
    }

    if (name) {
      brand.name = name;
      brand.slug = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    }
    if (logo !== undefined) brand.logo = logo;
    if (description !== undefined) brand.description = description;
    if (order !== undefined) brand.order = order;
    if (isActive !== undefined) brand.isActive = isActive;
    if (popular !== undefined) brand.popular = popular;

    await brand.save();

    // If name changed, update device models brandName
    if (name) {
      await DeviceModel.updateMany({ brandId: brand._id }, { brandName: name });
    }

    res.json(brand);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// DELETE brand (Admin)
router.delete('/:id', protectAdmin, async (req, res) => {
  try {
    const brand = await Brand.findById(req.params.id);
    if (!brand) {
      return res.status(404).json({ message: 'Brand not found' });
    }

    // Check if models exist under this brand
    const modelCount = await DeviceModel.countDocuments({ brandId: brand._id });
    if (modelCount > 0) {
      return res.status(400).json({ 
        message: `Cannot delete brand '${brand.name}' because it contains ${modelCount} active smartphone model(s). Remove or reassign them first.` 
      });
    }

    await brand.deleteOne();
    res.json({ message: 'Brand deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
