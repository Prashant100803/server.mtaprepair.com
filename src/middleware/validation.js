// Validation and Sanitization Middleware for Customer Forms

/**
 * Strict Indian mobile number validation
 * - Exactly 10 digits
 * - Starts with 6, 7, 8, or 9
 * - Disallows letters, spaces, special chars, emojis
 */
export const isValidIndianMobile = (phone) => {
  if (!phone || typeof phone !== 'string') return false;
  const clean = phone.trim();
  return /^[6-9]\d{9}$/.test(clean);
};

/**
 * Strict Email validation
 * - Valid username
 * - Exactly one @ symbol
 * - Valid domain with at least one dot and 2+ char TLD
 * - No consecutive dots (e.g. prashant@gmail..com is rejected)
 * - Must not start or end with @ or dot
 */
export const isValidEmail = (email) => {
  if (!email || typeof email !== 'string') return false;
  const clean = email.trim();
  if (clean.includes('..')) return false;
  if (clean.startsWith('@') || clean.endsWith('@')) return false;
  
  // Standard RFC 5322 compatible strict regex
  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  
  if (!emailRegex.test(clean)) return false;
  
  // Ensure the TLD has at least 2 characters and contains only letters
  const parts = clean.split('@');
  if (parts.length !== 2) return false;
  const domainParts = parts[1].split('.');
  if (domainParts.length < 2) return false;
  const tld = domainParts[domainParts.length - 1];
  if (!/^[a-zA-Z]{2,}$/.test(tld)) return false;

  return true;
};

/**
 * Customer Name validation
 * - Must be at least 2 characters
 * - Letters, spaces, dots, and hyphens only
 */
export const isValidCustomerName = (name) => {
  if (!name || typeof name !== 'string') return false;
  const clean = name.trim();
  if (clean.length < 2 || clean.length > 70) return false;
  return /^[a-zA-Z\s.'-]+$/.test(clean);
};

/**
 * Middleware: Validate Booking Creation
 */
export const validateBookingInput = (req, res, next) => {
  const {
    customerName,
    mobile,
    email,
    address,
    area,
    preferredDate,
    preferredTime,
    serviceType,
    brand,
    model,
    service,
    price
  } = req.body;

  const errors = {};

  // 1. Customer Full Name validation
  if (!customerName || !customerName.toString().trim()) {
    errors.customerName = 'Customer full name is required.';
  } else if (!isValidCustomerName(customerName)) {
    errors.customerName = 'Please enter a valid full name (minimum 2 letters, alphabets only).';
  }

  // 2. Mobile Number validation
  // Strip common formatting if passed, then test strict 10 digits
  const rawMobile = mobile ? String(mobile).replace(/\D/g, '') : '';
  if (!rawMobile) {
    errors.mobile = 'Mobile number is required.';
  } else if (rawMobile.length !== 10 || !isValidIndianMobile(rawMobile)) {
    errors.mobile = 'Please enter a valid 10-digit mobile number.';
  }

  // 3. Email Address validation (Optional in booking, but if provided, must be strictly valid)
  if (email && email.toString().trim() !== '') {
    const cleanEmail = email.toString().trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      errors.email = 'Please enter a valid email address.';
    }
  }

  // 4. Service Type & Address validation
  const effectiveServiceType = serviceType || 'Doorstep Repair';
  if (effectiveServiceType === 'Doorstep Repair') {
    if (!address || !address.toString().trim()) {
      errors.address = 'Complete doorstep address is required for doorstep repairs.';
    }
    if (!area || !area.toString().trim()) {
      errors.area = 'Area / Locality is required.';
    }
  }

  // 5. Preferred Appointment Slot
  if (!preferredDate || !preferredDate.toString().trim()) {
    errors.preferredDate = 'Preferred appointment date is required.';
  }
  if (!preferredTime || !preferredTime.toString().trim()) {
    errors.preferredTime = 'Preferred appointment time slot is required.';
  }

  // 6. Device Selection validation
  if (!brand || (!brand.id && !brand._id) || !brand.name) {
    errors.brand = 'Device brand must be selected.';
  }
  if (!model || (!model.id && !model._id) || !model.name) {
    errors.model = 'Device model must be selected.';
  }
  if (!service || (!service.id && !service._id) || !service.name) {
    errors.service = 'Repair service must be selected.';
  }
  if (price === undefined || price === null || isNaN(Number(price)) || Number(price) < 0) {
    errors.price = 'Valid repair price is required.';
  }

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({
      message: Object.values(errors)[0], // Return the first error as message
      errors
    });
  }

  // Sanitize values for downstream route handler
  req.body.customerName = customerName.trim();
  req.body.mobile = rawMobile;
  req.body.email = email ? email.trim().toLowerCase() : '';
  req.body.address = address ? address.trim() : (effectiveServiceType === 'Doorstep Repair' ? '' : 'Service Centre Desk');
  req.body.area = area ? area.trim() : (effectiveServiceType === 'Doorstep Repair' ? '' : 'Service Centre');

  next();
};

/**
 * Middleware: Validate Contact Form Submission
 */
export const validateContactInput = (req, res, next) => {
  const { name, email, phone, subject, message } = req.body;
  const errors = {};

  // 1. Name validation
  if (!name || !name.toString().trim()) {
    errors.name = 'Full name is required.';
  } else if (!isValidCustomerName(name)) {
    errors.name = 'Please enter a valid full name (minimum 2 letters, alphabets only).';
  }

  // 2. Phone validation
  const rawPhone = phone ? String(phone).replace(/\D/g, '') : '';
  if (!rawPhone) {
    errors.phone = 'Mobile number is required.';
  } else if (rawPhone.length !== 10 || !isValidIndianMobile(rawPhone)) {
    errors.phone = 'Please enter a valid 10-digit mobile number.';
  }

  // 3. Email validation
  if (!email || !email.toString().trim()) {
    errors.email = 'Email address is required.';
  } else {
    const cleanEmail = email.toString().trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      errors.email = 'Please enter a valid email address.';
    }
  }

  // 4. Message validation
  if (!message || !message.toString().trim()) {
    errors.message = 'Inquiry message cannot be empty.';
  } else if (message.trim().length < 5) {
    errors.message = 'Please provide at least 5 characters describing your inquiry.';
  }

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({
      message: Object.values(errors)[0],
      errors
    });
  }

  // Sanitize cleaned values
  req.body.name = name.trim();
  req.body.phone = rawPhone;
  req.body.email = email.trim().toLowerCase();
  req.body.subject = subject ? subject.trim() : 'General Inquiry';
  req.body.message = message.trim();

  next();
};
