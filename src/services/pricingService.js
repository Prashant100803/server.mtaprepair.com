// Server-side price calculation. The client never decides what a booking costs.
import mongoose from 'mongoose';
import ModelPricing from '../models/ModelPricing.js';
import RepairService from '../models/RepairService.js';
import DeviceModel from '../models/DeviceModel.js';
import Brand from '../models/Brand.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });

export async function computeQuote(modelId, serviceId) {
  if (!mongoose.isValidObjectId(modelId) || !mongoose.isValidObjectId(serviceId)) {
    throw httpError(400, 'Invalid device model or service.');
  }

  const [model, service] = await Promise.all([
    DeviceModel.findById(modelId).lean(),
    RepairService.findById(serviceId).lean()
  ]);
  if (!model || model.isActive === false) throw httpError(404, 'This device model is not available for booking.');
  if (!service || service.isActive === false) throw httpError(404, 'This repair service is not available for booking.');

  const brand = await Brand.findById(model.brandId).lean();
  if (!brand) throw httpError(404, 'Device brand not found.');

  const custom = await ModelPricing.findOne({ modelId, serviceId }).lean();
  if (custom && custom.isAvailable === false) {
    throw httpError(409, `${service.name} is currently unavailable for ${model.name}.`);
  }

  const price = custom ? custom.price : (service.basePrice || 999);
  if (!Number.isFinite(price) || price <= 0) throw httpError(409, 'Price is not configured for this service.');

  return {
    price,
    originalPrice: custom?.originalPrice || Math.round(price * 1.25),
    warranty: custom?.warranty || service.warranty || '6 Months Warranty',
    turnaroundTime: custom?.turnaroundTime || service.estimatedTime || '30-45 Mins',
    source: custom ? 'model_pricing' : 'service_base_price',
    serviceBasePrice: service.basePrice ?? null,
    model: { id: model._id, name: model.name, image: model.image || '' },
    brand: { id: brand._id, name: brand.name, slug: brand.slug || '', logo: brand.logo || '' },
    service: { id: service._id, name: service.name, description: service.description, estimatedTime: service.estimatedTime }
  };
}
