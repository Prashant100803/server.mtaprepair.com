import mongoose from 'mongoose';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import Brand from './models/Brand.js';
import DeviceModel from './models/DeviceModel.js';
import RepairService from './models/RepairService.js';
import ModelPricing from './models/ModelPricing.js';
import Settings from './models/Settings.js';
import AdminUser from './models/AdminUser.js';
import Booking from './models/Booking.js';

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap';

const seedDatabase = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('Connected to MongoDB for seeding...');

    // SAFETY: this script wipes brands, models, services, pricing, settings, admins and ALL bookings.
    if (process.env.NODE_ENV === 'production') {
      console.error('Refusing to seed: NODE_ENV=production. Seeding would delete live data.');
      process.exit(1);
    }
    const existingBookings = await Booking.countDocuments();
    if (existingBookings > 0 && !process.argv.includes('--wipe-all-data')) {
      console.error(`Refusing to seed: the database already has ${existingBookings} booking(s).`);
      console.error('Seeding DELETES all bookings, brands, models, services, pricing, settings and admin users.');
      console.error('If you really want that, back up first and re-run: node src/seed.js --wipe-all-data');
      process.exit(1);
    }

    // Clear existing data
    await Brand.deleteMany({});
    await DeviceModel.deleteMany({});
    await RepairService.deleteMany({});
    await ModelPricing.deleteMany({});
    await Settings.deleteMany({});
    await AdminUser.deleteMany({});
    await Booking.deleteMany({});

    console.log('Existing collections cleared.');

    // 1. Create Default Admin
    const salt = await bcrypt.genSalt(10);
    // Never ship a known default password: use ADMIN_INITIAL_PASSWORD or generate a random one
    const initialPassword = process.env.ADMIN_INITIAL_PASSWORD || crypto.randomBytes(12).toString('base64url');
    const hashedPassword = await bcrypt.hash(initialPassword, salt);
    await AdminUser.create({
      username: 'admin',
      email: 'admin@mtap.in',
      password: hashedPassword,
      name: 'Mtap Master Admin',
      role: 'admin'
    });
    console.log(`Admin user created: username "admin" (email admin@mtap.in), password: ${process.env.ADMIN_INITIAL_PASSWORD ? '(from ADMIN_INITIAL_PASSWORD)' : initialPassword}`);
    console.log('Change it any time with: npm run admin:password');

    // 2. Create Global Settings
    await Settings.create({
      websiteName: 'Mtap',
      tagline: 'Premium Doorstep Mobile Repair Services',
      businessPhone: '+91 98765 43210',
      businessWhatsApp: '+919876543210',
      businessEmail: 'support@mtap.in',
      workingHours: 'Mon - Sun: 9:00 AM – 9:00 PM',
      serviceArea: 'Mumbai Metropolitan Region (MMR) - South Mumbai, Western Suburbs, Central Mumbai, Navi Mumbai & Thane',
      doorstepEnabled: true,
      serviceCentreEnabled: true,
      heroHeading: 'Your Phone Deserves Expert Care.',
      heroDescription: 'Professional smartphone repairs, quality replacement parts, and convenient service right at your doorstep.',
      heroTrustIndicators: ['Doorstep Service', 'Upfront Pricing', 'Pay After Service'],
      aboutHeading: 'Technology Deserves Better Care.',
      aboutDescription: 'Mtap is focused on making smartphone repair simple, convenient, and reliable. We aim to provide professional repair solutions with transparent pricing, quality components, and customer-focused service.',
      aboutPoints: [
        'Technicians come to your home or office and repair your phone in front of you',
        'See the price upfront; any extra work needs your approval first',
        'Zero advance payment — pay after the repair is done',
        'Warranty terms are shown with every quote before you book'
      ]
    });
    console.log('Default settings created.');

    // 3. Create Brands (all 13 specified brands)
    const brandData = [
      { name: 'Apple', slug: 'apple', order: 1, popular: true, description: 'iPhone repair with genuine grade OLEDs & batteries', logo: 'apple' },
      { name: 'Samsung', slug: 'samsung', order: 2, popular: true, description: 'Galaxy S, Z & A series AMOLED screen & motherboard fixes', logo: 'samsung' },
      { name: 'OnePlus', slug: 'oneplus', order: 3, popular: true, description: 'Fast doorstep repairs for OnePlus flagship & Nord series', logo: 'oneplus' },
      { name: 'Google Pixel', slug: 'google-pixel', order: 4, popular: true, description: 'Specialized Pixel Tensor & camera module repairs', logo: 'google' },
      { name: 'Nothing', slug: 'nothing', order: 5, popular: true, description: 'Glyph interface & transparent back glass specialists', logo: 'nothing' },
      { name: 'Redmi', slug: 'redmi', order: 6, popular: true, description: 'Quick screen & battery replacement for Redmi & Note series', logo: 'redmi' },
      { name: 'Vivo', slug: 'vivo', order: 7, popular: false, description: 'V series & X series camera & screen repair', logo: 'vivo' },
      { name: 'Oppo', slug: 'oppo', order: 8, popular: false, description: 'Find & Reno series display and charging port repairs', logo: 'oppo' },
      { name: 'Realme', slug: 'realme', order: 9, popular: false, description: 'GT & Number series display and battery solutions', logo: 'realme' },
      { name: 'Motorola', slug: 'motorola', order: 10, popular: false, description: 'Edge & Razr foldable and glass repairs', logo: 'motorola' },
      { name: 'Honor', slug: 'honor', order: 11, popular: false, description: 'Magic & Number series precision doorstep repair', logo: 'honor' },
      { name: 'Asus', slug: 'asus', order: 12, popular: false, description: 'ROG Phone & Zenfone screen and thermal overhaul', logo: 'asus' },
      { name: 'Tecno', slug: 'tecno', order: 13, popular: false, description: 'Camon & Phantom series doorstep repair services', logo: 'tecno' }
    ];

    const insertedBrands = await Brand.insertMany(brandData);
    console.log(`Inserted ${insertedBrands.length} brands.`);

    const brandMap = {};
    insertedBrands.forEach(b => {
      brandMap[b.slug] = b;
    });

    // 4. Create Repair Services (all 9 specified services)
    const serviceData = [
      {
        name: 'Display Replacement',
        slug: 'display-replacement',
        description: 'Original grade OLED/AMOLED and FHD+ displays with true tone and high refresh-rate calibration.',
        icon: 'Smartphone',
        basePrice: 2499,
        warranty: '6 Months Warranty',
        estimatedTime: '30-45 Mins',
        highlights: ['Touch sensitivity calibration', 'True Tone restore', 'Scratch-resistant oleophobic coating', 'Zero dead pixel guarantee'],
        order: 1
      },
      {
        name: 'Battery Replacement',
        slug: 'battery-replacement',
        description: 'High-density grade A+ batteries restoring 100% battery health and peak performance without heating.',
        icon: 'BatteryCharging',
        basePrice: 1299,
        warranty: '6 Months Warranty',
        estimatedTime: '20-30 Mins',
        highlights: ['100% Battery Health indication', 'High cycle longevity', 'Anti-overheat surge protection', 'Safe doorstep disposal of old cell'],
        order: 2
      },
      {
        name: 'Back Glass Replacement',
        slug: 'back-glass-replacement',
        description: 'Laser-assisted back glass replacement with immaculate finish, wireless charging safety and factory fit.',
        icon: 'Layers',
        basePrice: 1599,
        warranty: '3 Months Warranty',
        estimatedTime: '45-60 Mins',
        highlights: ['Laser chassis separation', 'Preserves MagSafe / Qi charging', 'Zero frame bending', 'Exact color matching'],
        order: 3
      },
      {
        name: 'Charging Port Repair',
        slug: 'charging-port-repair',
        description: 'Type-C / Lightning dock flex replacement for loose connections, slow charging and OTG issues.',
        icon: 'Zap',
        basePrice: 999,
        warranty: '3 Months Warranty',
        estimatedTime: '30 Mins',
        highlights: ['Fast charge protocol verification', 'Mic & antenna dock check', 'Dust gasket sealing', 'Tested with fast wattage'],
        order: 4
      },
      {
        name: 'Camera Repair',
        slug: 'camera-repair',
        description: 'Resolution of blurry lens, OIS jitter, cracked outer sapphire glass, or sensor black screen.',
        icon: 'Camera',
        basePrice: 1799,
        warranty: '3 Months Warranty',
        estimatedTime: '30-45 Mins',
        highlights: ['OIS stabilization calibration', 'Ultra-wide & Telephoto focus check', 'Dust-free cleanroom assembly', 'Sapphire lens protection'],
        order: 5
      },
      {
        name: 'Speaker and Microphone Repair',
        slug: 'speaker-and-microphone-repair',
        description: 'Bottom loudspeaker, loud buzzing noise, low ringing volume or mic mute during calls.',
        icon: 'Volume2',
        basePrice: 899,
        warranty: '3 Months Warranty',
        estimatedTime: '25 Mins',
        highlights: ['Acoustic mesh replacement', 'Clear voice testing', 'High decibel distortion check', 'Water-resistant mesh install'],
        order: 6
      },
      {
        name: 'Ear Speaker Repair',
        slug: 'ear-speaker-repair',
        description: 'Restores faint in-call audio, proximity sensor glitches, and top stereo soundstage balance.',
        icon: 'Headphones',
        basePrice: 799,
        warranty: '3 Months Warranty',
        estimatedTime: '20 Mins',
        highlights: ['Proximity sensor preserve', 'Crystal clear in-ear audio', 'Debris ultrasonic cleaning', 'Face ID flex safety'],
        order: 7
      },
      {
        name: 'Software Troubleshooting',
        slug: 'software-troubleshooting',
        description: 'Bootloop fix, bricked OS recovery, storage optimization, data backup, and firmware flashing.',
        icon: 'Terminal',
        basePrice: 699,
        warranty: '30 Days Support',
        estimatedTime: '30 Mins',
        highlights: ['Safe data preservation', 'Clean official stock OS flash', 'Boot freeze resolution', 'Security patch updates'],
        order: 8
      },
      {
        name: 'Water Damage Inspection',
        slug: 'water-damage-inspection',
        description: 'Ultrasonic motherboard chemical de-oxidation, short-circuit diagnosis, and thermal scan.',
        icon: 'Droplets',
        basePrice: 999,
        warranty: '3 Months Warranty',
        estimatedTime: '60 Mins',
        highlights: ['Ultrasonic PCB cleaning', 'Thermal camera short check', 'Component micro-soldering', 'Detailed component health report'],
        order: 9
      }
    ];

    const insertedServices = await RepairService.insertMany(serviceData);
    console.log(`Inserted ${insertedServices.length} repair services.`);

    // 5. Create Models for Brands
    const modelCatalog = [
      // Apple
      { brand: 'apple', name: 'iPhone 17 Pro Max', series: 'Flagship', releaseYear: 2025, featured: true, order: 1 },
      { brand: 'apple', name: 'iPhone 17 Pro', series: 'Flagship', releaseYear: 2025, featured: true, order: 2 },
      { brand: 'apple', name: 'iPhone 16 Pro Max', series: 'Flagship', releaseYear: 2024, featured: true, order: 3 },
      { brand: 'apple', name: 'iPhone 16 Pro', series: 'Flagship', releaseYear: 2024, featured: true, order: 4 },
      { brand: 'apple', name: 'iPhone 16', series: 'Standard', releaseYear: 2024, featured: false, order: 5 },
      { brand: 'apple', name: 'iPhone 15 Pro Max', series: 'Flagship', releaseYear: 2023, featured: true, order: 6 },
      { brand: 'apple', name: 'iPhone 15 Pro', series: 'Flagship', releaseYear: 2023, featured: false, order: 7 },
      { brand: 'apple', name: 'iPhone 15', series: 'Standard', releaseYear: 2023, featured: false, order: 8 },
      { brand: 'apple', name: 'iPhone 14 Pro Max', series: 'Flagship', releaseYear: 2022, featured: false, order: 9 },
      { brand: 'apple', name: 'iPhone 14', series: 'Standard', releaseYear: 2022, featured: false, order: 10 },
      { brand: 'apple', name: 'iPhone 13 Pro Max', series: 'Flagship', releaseYear: 2021, featured: false, order: 11 },
      { brand: 'apple', name: 'iPhone 13', series: 'Standard', releaseYear: 2021, featured: false, order: 12 },
      { brand: 'apple', name: 'iPhone 12', series: 'Standard', releaseYear: 2020, featured: false, order: 13 },
      { brand: 'apple', name: 'iPhone 11', series: 'Standard', releaseYear: 2019, featured: false, order: 14 },

      // Samsung
      { brand: 'samsung', name: 'Galaxy S24 Ultra', series: 'Galaxy S Series', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'samsung', name: 'Galaxy S24 Plus', series: 'Galaxy S Series', releaseYear: 2024, featured: false, order: 2 },
      { brand: 'samsung', name: 'Galaxy S24', series: 'Galaxy S Series', releaseYear: 2024, featured: false, order: 3 },
      { brand: 'samsung', name: 'Galaxy S23 Ultra', series: 'Galaxy S Series', releaseYear: 2023, featured: true, order: 4 },
      { brand: 'samsung', name: 'Galaxy Z Fold 6', series: 'Foldables', releaseYear: 2024, featured: true, order: 5 },
      { brand: 'samsung', name: 'Galaxy Z Flip 6', series: 'Foldables', releaseYear: 2024, featured: false, order: 6 },
      { brand: 'samsung', name: 'Galaxy A55 5G', series: 'Galaxy A Series', releaseYear: 2024, featured: false, order: 7 },
      { brand: 'samsung', name: 'Galaxy A35 5G', series: 'Galaxy A Series', releaseYear: 2024, featured: false, order: 8 },

      // OnePlus
      { brand: 'oneplus', name: 'OnePlus 12', series: 'Flagship', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'oneplus', name: 'OnePlus 12R', series: 'Performance', releaseYear: 2024, featured: false, order: 2 },
      { brand: 'oneplus', name: 'OnePlus 11 5G', series: 'Flagship', releaseYear: 2023, featured: false, order: 3 },
      { brand: 'oneplus', name: 'OnePlus Open', series: 'Foldables', releaseYear: 2023, featured: true, order: 4 },
      { brand: 'oneplus', name: 'OnePlus Nord 4', series: 'Nord Series', releaseYear: 2024, featured: false, order: 5 },
      { brand: 'oneplus', name: 'OnePlus Nord CE 4', series: 'Nord Series', releaseYear: 2024, featured: false, order: 6 },

      // Google Pixel
      { brand: 'google-pixel', name: 'Pixel 9 Pro XL', series: 'Pixel 9', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'google-pixel', name: 'Pixel 9 Pro', series: 'Pixel 9', releaseYear: 2024, featured: true, order: 2 },
      { brand: 'google-pixel', name: 'Pixel 9', series: 'Pixel 9', releaseYear: 2024, featured: false, order: 3 },
      { brand: 'google-pixel', name: 'Pixel 8 Pro', series: 'Pixel 8', releaseYear: 2023, featured: false, order: 4 },
      { brand: 'google-pixel', name: 'Pixel 8a', series: 'Pixel A-Series', releaseYear: 2024, featured: false, order: 5 },
      { brand: 'google-pixel', name: 'Pixel 7 Pro', series: 'Pixel 7', releaseYear: 2022, featured: false, order: 6 },

      // Nothing
      { brand: 'nothing', name: 'Nothing Phone (2)', series: 'Flagship', releaseYear: 2023, featured: true, order: 1 },
      { brand: 'nothing', name: 'Nothing Phone (2a) Plus', series: 'Mid-Range', releaseYear: 2024, featured: true, order: 2 },
      { brand: 'nothing', name: 'Nothing Phone (2a)', series: 'Mid-Range', releaseYear: 2024, featured: false, order: 3 },
      { brand: 'nothing', name: 'Nothing Phone (1)', series: 'First Gen', releaseYear: 2022, featured: false, order: 4 },

      // Redmi
      { brand: 'redmi', name: 'Redmi Note 13 Pro+ 5G', series: 'Note Series', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'redmi', name: 'Redmi Note 13 Pro', series: 'Note Series', releaseYear: 2024, featured: false, order: 2 },
      { brand: 'redmi', name: 'Redmi Note 12 Pro', series: 'Note Series', releaseYear: 2023, featured: false, order: 3 },
      { brand: 'redmi', name: 'Redmi 13C 5G', series: 'Budget Series', releaseYear: 2024, featured: false, order: 4 },

      // Vivo
      { brand: 'vivo', name: 'Vivo X100 Pro', series: 'X Series', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'vivo', name: 'Vivo V40 Pro', series: 'V Series', releaseYear: 2024, featured: false, order: 2 },
      { brand: 'vivo', name: 'Vivo V30 Pro', series: 'V Series', releaseYear: 2024, featured: false, order: 3 },

      // Oppo
      { brand: 'oppo', name: 'Oppo Find X7 Ultra', series: 'Find Series', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'oppo', name: 'Oppo Reno 12 Pro', series: 'Reno Series', releaseYear: 2024, featured: false, order: 2 },
      { brand: 'oppo', name: 'Oppo Reno 11 Pro', series: 'Reno Series', releaseYear: 2024, featured: false, order: 3 },

      // Realme
      { brand: 'realme', name: 'Realme GT 6', series: 'GT Series', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'realme', name: 'Realme 13 Pro+', series: 'Number Series', releaseYear: 2024, featured: false, order: 2 },
      { brand: 'realme', name: 'Realme 12 Pro+', series: 'Number Series', releaseYear: 2024, featured: false, order: 3 },

      // Motorola
      { brand: 'motorola', name: 'Motorola Edge 50 Ultra', series: 'Edge Series', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'motorola', name: 'Motorola Razr 50 Ultra', series: 'Razr Foldables', releaseYear: 2024, featured: true, order: 2 },
      { brand: 'motorola', name: 'Motorola Edge 50 Pro', series: 'Edge Series', releaseYear: 2024, featured: false, order: 3 },

      // Honor
      { brand: 'honor', name: 'Honor Magic 6 Pro', series: 'Magic Series', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'honor', name: 'Honor 200 Pro', series: 'Number Series', releaseYear: 2024, featured: false, order: 2 },

      // Asus
      { brand: 'asus', name: 'Asus ROG Phone 8 Pro', series: 'Gaming', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'asus', name: 'Asus Zenfone 11 Ultra', series: 'Compact/Zenfone', releaseYear: 2024, featured: false, order: 2 },

      // Tecno
      { brand: 'tecno', name: 'Tecno Phantom V Fold 2', series: 'Phantom', releaseYear: 2024, featured: true, order: 1 },
      { brand: 'tecno', name: 'Tecno Camon 30 Premier', series: 'Camon', releaseYear: 2024, featured: false, order: 2 }
    ];

    const modelDocs = [];
    for (const item of modelCatalog) {
      const parentBrand = brandMap[item.brand];
      if (parentBrand) {
        const slug = item.name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
        modelDocs.push({
          name: item.name,
          slug,
          brandId: parentBrand._id,
          brandName: parentBrand.name,
          series: item.series,
          releaseYear: item.releaseYear,
          featured: item.featured,
          order: item.order,
          isActive: true
        });
      }
    }

    const insertedModels = await DeviceModel.insertMany(modelDocs);
    console.log(`Inserted ${insertedModels.length} device models.`);

    // 6. Build Dynamic Model Pricing Matrix
    // For every model and every repair service, configure realistic tiered pricing
    const pricingEntries = [];

    // Helper multipliers for tiers
    const getBrandMultiplier = (brandSlug, modelName) => {
      if (brandSlug === 'apple') {
        if (modelName.includes('17') || modelName.includes('16 Pro') || modelName.includes('15 Pro')) return 2.6;
        if (modelName.includes('15') || modelName.includes('14 Pro')) return 2.2;
        if (modelName.includes('14') || modelName.includes('13 Pro')) return 1.8;
        return 1.4;
      }
      if (brandSlug === 'samsung') {
        if (modelName.includes('Fold') || modelName.includes('Ultra')) return 2.4;
        if (modelName.includes('S24') || modelName.includes('S23')) return 1.9;
        return 1.2;
      }
      if (brandSlug === 'google-pixel') {
        if (modelName.includes('Pro')) return 2.0;
        return 1.4;
      }
      if (brandSlug === 'oneplus') {
        if (modelName.includes('Open') || modelName.includes('12')) return 1.8;
        return 1.2;
      }
      return 1.0;
    };

    for (const model of insertedModels) {
      const parentBrand = insertedBrands.find(b => b._id.toString() === model.brandId.toString());
      const multiplier = getBrandMultiplier(parentBrand ? parentBrand.slug : '', model.name);

      for (const service of insertedServices) {
        let baseCost = service.basePrice;
        let price = Math.round((baseCost * multiplier) / 50) * 50; // rounded nicely to 50s
        let originalPrice = Math.round((price * 1.25) / 50) * 50;
        let discountPercent = Math.round(((originalPrice - price) / originalPrice) * 100);

        pricingEntries.push({
          modelId: model._id,
          serviceId: service._id,
          price,
          originalPrice,
          discountPercent,
          warranty: service.warranty,
          turnaroundTime: service.estimatedTime,
          isAvailable: true,
          notes: 'Doorstep repair includes sanitized technician toolkit and post-service warranty certificate.'
        });
      }
    }

    await ModelPricing.insertMany(pricingEntries);
    console.log(`Configured ${pricingEntries.length} model-specific dynamic pricing records.`);

    // No sample bookings: real bookings come only from customers (test data was removed on the owner's request)
    console.log('Database seeding complete successfully!');
    process.exit(0);
  } catch (error) {
    console.error('Seeding failed:', error);
    process.exit(1);
  }
};

seedDatabase();
