import mongoose from 'mongoose';
import Brand from './models/Brand.js';
import DeviceModel from './models/DeviceModel.js';
import dotenv from 'dotenv';

dotenv.config();
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap';

const ALL_BRAND_MODELS = {
  apple: [
    { name: 'iPhone 16 Pro Max', releaseYear: 2024, series: 'iPhone 16 Series', featured: true },
    { name: 'iPhone 16 Pro', releaseYear: 2024, series: 'iPhone 16 Series', featured: true },
    { name: 'iPhone 16 Plus', releaseYear: 2024, series: 'iPhone 16 Series', featured: true },
    { name: 'iPhone 16', releaseYear: 2024, series: 'iPhone 16 Series', featured: true },
    { name: 'iPhone 15 Pro Max', releaseYear: 2023, series: 'iPhone 15 Series', featured: true },
    { name: 'iPhone 15 Pro', releaseYear: 2023, series: 'iPhone 15 Series', featured: true },
    { name: 'iPhone 15 Plus', releaseYear: 2023, series: 'iPhone 15 Series' },
    { name: 'iPhone 15', releaseYear: 2023, series: 'iPhone 15 Series', featured: true },
    { name: 'iPhone 14 Pro Max', releaseYear: 2022, series: 'iPhone 14 Series' },
    { name: 'iPhone 14 Pro', releaseYear: 2022, series: 'iPhone 14 Series' },
    { name: 'iPhone 14 Plus', releaseYear: 2022, series: 'iPhone 14 Series' },
    { name: 'iPhone 14', releaseYear: 2022, series: 'iPhone 14 Series' },
    { name: 'iPhone 13 Pro Max', releaseYear: 2021, series: 'iPhone 13 Series' },
    { name: 'iPhone 13 Pro', releaseYear: 2021, series: 'iPhone 13 Series' },
    { name: 'iPhone 13', releaseYear: 2021, series: 'iPhone 13 Series' },
    { name: 'iPhone 13 mini', releaseYear: 2021, series: 'iPhone 13 Series' },
    { name: 'iPhone 12 Pro Max', releaseYear: 2020, series: 'iPhone 12 Series' },
    { name: 'iPhone 12 Pro', releaseYear: 2020, series: 'iPhone 12 Series' },
    { name: 'iPhone 12', releaseYear: 2020, series: 'iPhone 12 Series' },
    { name: 'iPhone 12 mini', releaseYear: 2020, series: 'iPhone 12 Series' },
    { name: 'iPhone 11 Pro Max', releaseYear: 2019, series: 'iPhone 11 Series' },
    { name: 'iPhone 11 Pro', releaseYear: 2019, series: 'iPhone 11 Series' },
    { name: 'iPhone 11', releaseYear: 2019, series: 'iPhone 11 Series' },
    { name: 'iPhone XS Max', releaseYear: 2018, series: 'iPhone X Series' },
    { name: 'iPhone XS', releaseYear: 2018, series: 'iPhone X Series' },
    { name: 'iPhone XR', releaseYear: 2018, series: 'iPhone X Series' },
    { name: 'iPhone X', releaseYear: 2017, series: 'iPhone X Series' },
    { name: 'iPhone SE (3rd Gen)', releaseYear: 2022, series: 'iPhone SE Series' },
    { name: 'iPhone SE (2nd Gen)', releaseYear: 2020, series: 'iPhone SE Series' },
    { name: 'iPhone 8 Plus', releaseYear: 2017, series: 'iPhone 8 Series' },
    { name: 'iPhone 8', releaseYear: 2017, series: 'iPhone 8 Series' }
  ],

  samsung: [
    { name: 'Galaxy S24 Ultra', releaseYear: 2024, series: 'Galaxy S Series', featured: true },
    { name: 'Galaxy S24+', releaseYear: 2024, series: 'Galaxy S Series', featured: true },
    { name: 'Galaxy S24', releaseYear: 2024, series: 'Galaxy S Series', featured: true },
    { name: 'Galaxy S23 Ultra', releaseYear: 2023, series: 'Galaxy S Series', featured: true },
    { name: 'Galaxy S23+', releaseYear: 2023, series: 'Galaxy S Series' },
    { name: 'Galaxy S23', releaseYear: 2023, series: 'Galaxy S Series' },
    { name: 'Galaxy S23 FE', releaseYear: 2023, series: 'Galaxy S Series' },
    { name: 'Galaxy S22 Ultra', releaseYear: 2022, series: 'Galaxy S Series' },
    { name: 'Galaxy S22+', releaseYear: 2022, series: 'Galaxy S Series' },
    { name: 'Galaxy S22', releaseYear: 2022, series: 'Galaxy S Series' },
    { name: 'Galaxy S21 Ultra', releaseYear: 2021, series: 'Galaxy S Series' },
    { name: 'Galaxy S21+', releaseYear: 2021, series: 'Galaxy S Series' },
    { name: 'Galaxy S21', releaseYear: 2021, series: 'Galaxy S Series' },
    { name: 'Galaxy S21 FE 5G', releaseYear: 2022, series: 'Galaxy S Series' },
    { name: 'Galaxy S20 FE 5G', releaseYear: 2020, series: 'Galaxy S Series' },
    { name: 'Galaxy Z Fold 6', releaseYear: 2024, series: 'Galaxy Z Foldable', featured: true },
    { name: 'Galaxy Z Flip 6', releaseYear: 2024, series: 'Galaxy Z Foldable', featured: true },
    { name: 'Galaxy Z Fold 5', releaseYear: 2023, series: 'Galaxy Z Foldable' },
    { name: 'Galaxy Z Flip 5', releaseYear: 2023, series: 'Galaxy Z Foldable' },
    { name: 'Galaxy Z Fold 4', releaseYear: 2022, series: 'Galaxy Z Foldable' },
    { name: 'Galaxy Z Flip 4', releaseYear: 2022, series: 'Galaxy Z Foldable' },
    { name: 'Galaxy Note 20 Ultra 5G', releaseYear: 2020, series: 'Galaxy Note Series' },
    { name: 'Galaxy Note 20', releaseYear: 2020, series: 'Galaxy Note Series' },
    { name: 'Galaxy A55 5G', releaseYear: 2024, series: 'Galaxy A Series', featured: true },
    { name: 'Galaxy A35 5G', releaseYear: 2024, series: 'Galaxy A Series' },
    { name: 'Galaxy A54 5G', releaseYear: 2023, series: 'Galaxy A Series' },
    { name: 'Galaxy A34 5G', releaseYear: 2023, series: 'Galaxy A Series' },
    { name: 'Galaxy A73 5G', releaseYear: 2022, series: 'Galaxy A Series' },
    { name: 'Galaxy A53 5G', releaseYear: 2022, series: 'Galaxy A Series' },
    { name: 'Galaxy A33 5G', releaseYear: 2022, series: 'Galaxy A Series' },
    { name: 'Galaxy A25 5G', releaseYear: 2024, series: 'Galaxy A Series' },
    { name: 'Galaxy A15 5G', releaseYear: 2024, series: 'Galaxy A Series' },
    { name: 'Galaxy M54 5G', releaseYear: 2023, series: 'Galaxy M Series' },
    { name: 'Galaxy M34 5G', releaseYear: 2023, series: 'Galaxy M Series' },
    { name: 'Galaxy F54 5G', releaseYear: 2023, series: 'Galaxy F Series' }
  ],

  oneplus: [
    { name: 'OnePlus 12', releaseYear: 2024, series: 'OnePlus Flagship', featured: true },
    { name: 'OnePlus 12R', releaseYear: 2024, series: 'OnePlus Flagship', featured: true },
    { name: 'OnePlus 11 5G', releaseYear: 2023, series: 'OnePlus Flagship', featured: true },
    { name: 'OnePlus 11R 5G', releaseYear: 2023, series: 'OnePlus Flagship' },
    { name: 'OnePlus 10 Pro 5G', releaseYear: 2022, series: 'OnePlus Flagship' },
    { name: 'OnePlus 10T 5G', releaseYear: 2022, series: 'OnePlus Flagship' },
    { name: 'OnePlus 10R 5G', releaseYear: 2022, series: 'OnePlus Flagship' },
    { name: 'OnePlus 9 Pro 5G', releaseYear: 2021, series: 'OnePlus 9 Series' },
    { name: 'OnePlus 9 5G', releaseYear: 2021, series: 'OnePlus 9 Series' },
    { name: 'OnePlus 9R 5G', releaseYear: 2021, series: 'OnePlus 9 Series' },
    { name: 'OnePlus 9RT 5G', releaseYear: 2021, series: 'OnePlus 9 Series' },
    { name: 'OnePlus 8 Pro', releaseYear: 2020, series: 'OnePlus 8 Series' },
    { name: 'OnePlus 8', releaseYear: 2020, series: 'OnePlus 8 Series' },
    { name: 'OnePlus 8T', releaseYear: 2020, series: 'OnePlus 8 Series' },
    { name: 'OnePlus 7T Pro', releaseYear: 2019, series: 'OnePlus 7 Series' },
    { name: 'OnePlus 7T', releaseYear: 2019, series: 'OnePlus 7 Series' },
    { name: 'OnePlus 7 Pro', releaseYear: 2019, series: 'OnePlus 7 Series' },
    { name: 'OnePlus 7', releaseYear: 2019, series: 'OnePlus 7 Series' },
    { name: 'OnePlus Open', releaseYear: 2023, series: 'OnePlus Foldable', featured: true },
    { name: 'OnePlus Nord 4', releaseYear: 2024, series: 'OnePlus Nord Series', featured: true },
    { name: 'OnePlus Nord 3 5G', releaseYear: 2023, series: 'OnePlus Nord Series' },
    { name: 'OnePlus Nord 2T 5G', releaseYear: 2022, series: 'OnePlus Nord Series' },
    { name: 'OnePlus Nord 2 5G', releaseYear: 2021, series: 'OnePlus Nord Series' },
    { name: 'OnePlus Nord CE 4', releaseYear: 2024, series: 'OnePlus Nord CE' },
    { name: 'OnePlus Nord CE 4 Lite 5G', releaseYear: 2024, series: 'OnePlus Nord CE' },
    { name: 'OnePlus Nord CE 3 5G', releaseYear: 2023, series: 'OnePlus Nord CE' },
    { name: 'OnePlus Nord CE 3 Lite 5G', releaseYear: 2023, series: 'OnePlus Nord CE' }
  ],

  'google-pixel': [
    { name: 'Pixel 9 Pro XL', releaseYear: 2024, series: 'Pixel 9 Series', featured: true },
    { name: 'Pixel 9 Pro', releaseYear: 2024, series: 'Pixel 9 Series', featured: true },
    { name: 'Pixel 9', releaseYear: 2024, series: 'Pixel 9 Series', featured: true },
    { name: 'Pixel 9 Pro Fold', releaseYear: 2024, series: 'Pixel 9 Series', featured: true },
    { name: 'Pixel 8 Pro', releaseYear: 2023, series: 'Pixel 8 Series', featured: true },
    { name: 'Pixel 8', releaseYear: 2023, series: 'Pixel 8 Series', featured: true },
    { name: 'Pixel 8a', releaseYear: 2024, series: 'Pixel 8 Series', featured: true },
    { name: 'Pixel 7 Pro', releaseYear: 2022, series: 'Pixel 7 Series' },
    { name: 'Pixel 7', releaseYear: 2022, series: 'Pixel 7 Series' },
    { name: 'Pixel 7a', releaseYear: 2023, series: 'Pixel 7 Series' },
    { name: 'Pixel Fold', releaseYear: 2023, series: 'Pixel Foldable' },
    { name: 'Pixel 6 Pro', releaseYear: 2021, series: 'Pixel 6 Series' },
    { name: 'Pixel 6', releaseYear: 2021, series: 'Pixel 6 Series' },
    { name: 'Pixel 6a', releaseYear: 2022, series: 'Pixel 6 Series' },
    { name: 'Pixel 5', releaseYear: 2020, series: 'Pixel 5 Series' },
    { name: 'Pixel 4a', releaseYear: 2020, series: 'Pixel 4 Series' }
  ],

  nothing: [
    { name: 'Nothing Phone (2a) Plus', releaseYear: 2024, series: 'Nothing Phone Series', featured: true },
    { name: 'Nothing Phone (2a)', releaseYear: 2024, series: 'Nothing Phone Series', featured: true },
    { name: 'Nothing Phone (2)', releaseYear: 2023, series: 'Nothing Phone Series', featured: true },
    { name: 'Nothing Phone (1)', releaseYear: 2022, series: 'Nothing Phone Series', featured: true },
    { name: 'CMF Phone 1 by Nothing', releaseYear: 2024, series: 'CMF Series', featured: true }
  ],

  redmi: [
    { name: 'Redmi Note 13 Pro+ 5G', releaseYear: 2024, series: 'Redmi Note 13 Series', featured: true },
    { name: 'Redmi Note 13 Pro 5G', releaseYear: 2024, series: 'Redmi Note 13 Series', featured: true },
    { name: 'Redmi Note 13 5G', releaseYear: 2024, series: 'Redmi Note 13 Series' },
    { name: 'Redmi Note 12 Pro+ 5G', releaseYear: 2023, series: 'Redmi Note 12 Series' },
    { name: 'Redmi Note 12 Pro 5G', releaseYear: 2023, series: 'Redmi Note 12 Series' },
    { name: 'Redmi Note 12 5G', releaseYear: 2023, series: 'Redmi Note 12 Series' },
    { name: 'Redmi Note 11 Pro+ 5G', releaseYear: 2022, series: 'Redmi Note 11 Series' },
    { name: 'Redmi Note 11 Pro', releaseYear: 2022, series: 'Redmi Note 11 Series' },
    { name: 'Redmi Note 11', releaseYear: 2022, series: 'Redmi Note 11 Series' },
    { name: 'Redmi Note 11S', releaseYear: 2022, series: 'Redmi Note 11 Series' },
    { name: 'Redmi Note 10 Pro Max', releaseYear: 2021, series: 'Redmi Note 10 Series' },
    { name: 'Redmi Note 10 Pro', releaseYear: 2021, series: 'Redmi Note 10 Series' },
    { name: 'Redmi Note 10', releaseYear: 2021, series: 'Redmi Note 10 Series' },
    { name: 'Redmi 13 5G', releaseYear: 2024, series: 'Redmi Number Series' },
    { name: 'Redmi 13C 5G', releaseYear: 2023, series: 'Redmi Number Series' },
    { name: 'Redmi 12 5G', releaseYear: 2023, series: 'Redmi Number Series' },
    { name: 'Redmi 12C', releaseYear: 2023, series: 'Redmi Number Series' },
    { name: 'Redmi K50i 5G', releaseYear: 2022, series: 'Redmi K Series' },
    { name: 'Xiaomi 14 Ultra', releaseYear: 2024, series: 'Xiaomi Flagship', featured: true },
    { name: 'Xiaomi 14', releaseYear: 2024, series: 'Xiaomi Flagship', featured: true },
    { name: 'Xiaomi 13 Pro', releaseYear: 2023, series: 'Xiaomi Flagship' },
    { name: 'Xiaomi 12 Pro', releaseYear: 2022, series: 'Xiaomi Flagship' },
    { name: 'Xiaomi 11T Pro 5G', releaseYear: 2021, series: 'Xiaomi Series' }
  ],

  vivo: [
    { name: 'Vivo X100 Pro 5G', releaseYear: 2024, series: 'Vivo X Series', featured: true },
    { name: 'Vivo X100 5G', releaseYear: 2024, series: 'Vivo X Series', featured: true },
    { name: 'Vivo X90 Pro', releaseYear: 2023, series: 'Vivo X Series' },
    { name: 'Vivo X90', releaseYear: 2023, series: 'Vivo X Series' },
    { name: 'Vivo X80 Pro', releaseYear: 2022, series: 'Vivo X Series' },
    { name: 'Vivo X80', releaseYear: 2022, series: 'Vivo X Series' },
    { name: 'Vivo V40 Pro', releaseYear: 2024, series: 'Vivo V Series', featured: true },
    { name: 'Vivo V40', releaseYear: 2024, series: 'Vivo V Series', featured: true },
    { name: 'Vivo V40e', releaseYear: 2024, series: 'Vivo V Series' },
    { name: 'Vivo V30 Pro', releaseYear: 2024, series: 'Vivo V Series', featured: true },
    { name: 'Vivo V30', releaseYear: 2024, series: 'Vivo V Series' },
    { name: 'Vivo V30e', releaseYear: 2024, series: 'Vivo V Series' },
    { name: 'Vivo V29 Pro', releaseYear: 2023, series: 'Vivo V Series' },
    { name: 'Vivo V29', releaseYear: 2023, series: 'Vivo V Series' },
    { name: 'Vivo V29e', releaseYear: 2023, series: 'Vivo V Series' },
    { name: 'Vivo V27 Pro', releaseYear: 2023, series: 'Vivo V Series' },
    { name: 'Vivo V27', releaseYear: 2023, series: 'Vivo V Series' },
    { name: 'Vivo V25 Pro', releaseYear: 2022, series: 'Vivo V Series' },
    { name: 'Vivo T3 Pro 5G', releaseYear: 2024, series: 'Vivo T Series', featured: true },
    { name: 'Vivo T3 5G', releaseYear: 2024, series: 'Vivo T Series' },
    { name: 'Vivo T3x 5G', releaseYear: 2024, series: 'Vivo T Series' },
    { name: 'Vivo T2 Pro 5G', releaseYear: 2023, series: 'Vivo T Series' },
    { name: 'Vivo T2 5G', releaseYear: 2023, series: 'Vivo T Series' },
    { name: 'Vivo Y200 5G', releaseYear: 2023, series: 'Vivo Y Series' },
    { name: 'Vivo Y200e 5G', releaseYear: 2024, series: 'Vivo Y Series' },
    { name: 'Vivo Y58 5G', releaseYear: 2024, series: 'Vivo Y Series' },
    { name: 'Vivo Y28 5G', releaseYear: 2024, series: 'Vivo Y Series' }
  ],

  oppo: [
    { name: 'Oppo Find X7 Ultra', releaseYear: 2024, series: 'Oppo Find Series', featured: true },
    { name: 'Oppo Find N3 Flip', releaseYear: 2023, series: 'Oppo Find Series', featured: true },
    { name: 'Oppo Find N2 Flip', releaseYear: 2023, series: 'Oppo Find Series' },
    { name: 'Oppo Reno 12 Pro 5G', releaseYear: 2024, series: 'Oppo Reno Series', featured: true },
    { name: 'Oppo Reno 12 5G', releaseYear: 2024, series: 'Oppo Reno Series', featured: true },
    { name: 'Oppo Reno 11 Pro 5G', releaseYear: 2024, series: 'Oppo Reno Series', featured: true },
    { name: 'Oppo Reno 11 5G', releaseYear: 2024, series: 'Oppo Reno Series' },
    { name: 'Oppo Reno 10 Pro+ 5G', releaseYear: 2023, series: 'Oppo Reno Series' },
    { name: 'Oppo Reno 10 Pro 5G', releaseYear: 2023, series: 'Oppo Reno Series' },
    { name: 'Oppo Reno 10 5G', releaseYear: 2023, series: 'Oppo Reno Series' },
    { name: 'Oppo Reno 8 Pro 5G', releaseYear: 2022, series: 'Oppo Reno Series' },
    { name: 'Oppo Reno 8 5G', releaseYear: 2022, series: 'Oppo Reno Series' },
    { name: 'Oppo F27 Pro+ 5G', releaseYear: 2024, series: 'Oppo F Series', featured: true },
    { name: 'Oppo F25 Pro 5G', releaseYear: 2024, series: 'Oppo F Series', featured: true },
    { name: 'Oppo F23 5G', releaseYear: 2023, series: 'Oppo F Series' },
    { name: 'Oppo F21 Pro 5G', releaseYear: 2022, series: 'Oppo F Series' },
    { name: 'Oppo F21s Pro', releaseYear: 2022, series: 'Oppo F Series' },
    { name: 'Oppo A3 Pro 5G', releaseYear: 2024, series: 'Oppo A Series' },
    { name: 'Oppo A79 5G', releaseYear: 2023, series: 'Oppo A Series' },
    { name: 'Oppo A59 5G', releaseYear: 2023, series: 'Oppo A Series' },
    { name: 'Oppo A78 5G', releaseYear: 2023, series: 'Oppo A Series' },
    { name: 'Oppo A58', releaseYear: 2023, series: 'Oppo A Series' }
  ],

  realme: [
    { name: 'Realme GT 6', releaseYear: 2024, series: 'Realme GT Series', featured: true },
    { name: 'Realme GT 6T', releaseYear: 2024, series: 'Realme GT Series', featured: true },
    { name: 'Realme GT 2 Pro', releaseYear: 2022, series: 'Realme GT Series' },
    { name: 'Realme GT Neo 3', releaseYear: 2022, series: 'Realme GT Series' },
    { name: 'Realme 13 Pro+ 5G', releaseYear: 2024, series: 'Realme Number Series', featured: true },
    { name: 'Realme 13 Pro 5G', releaseYear: 2024, series: 'Realme Number Series', featured: true },
    { name: 'Realme 13+ 5G', releaseYear: 2024, series: 'Realme Number Series' },
    { name: 'Realme 12 Pro+ 5G', releaseYear: 2024, series: 'Realme Number Series', featured: true },
    { name: 'Realme 12 Pro 5G', releaseYear: 2024, series: 'Realme Number Series' },
    { name: 'Realme 12+ 5G', releaseYear: 2024, series: 'Realme Number Series' },
    { name: 'Realme 12 5G', releaseYear: 2024, series: 'Realme Number Series' },
    { name: 'Realme 12x 5G', releaseYear: 2024, series: 'Realme Number Series' },
    { name: 'Realme 11 Pro+ 5G', releaseYear: 2023, series: 'Realme Number Series' },
    { name: 'Realme 11 Pro 5G', releaseYear: 2023, series: 'Realme Number Series' },
    { name: 'Realme 11 5G', releaseYear: 2023, series: 'Realme Number Series' },
    { name: 'Realme 11x 5G', releaseYear: 2023, series: 'Realme Number Series' },
    { name: 'Realme 10 Pro+ 5G', releaseYear: 2022, series: 'Realme Number Series' },
    { name: 'Realme 10 Pro 5G', releaseYear: 2022, series: 'Realme Number Series' },
    { name: 'Realme 9 Pro+ 5G', releaseYear: 2022, series: 'Realme Number Series' },
    { name: 'Realme 9 Pro 5G', releaseYear: 2022, series: 'Realme Number Series' },
    { name: 'Realme Narzo 70 Pro 5G', releaseYear: 2024, series: 'Realme Narzo Series', featured: true },
    { name: 'Realme Narzo 70 Turbo 5G', releaseYear: 2024, series: 'Realme Narzo Series' },
    { name: 'Realme Narzo 60 Pro 5G', releaseYear: 2023, series: 'Realme Narzo Series' },
    { name: 'Realme Narzo 60 5G', releaseYear: 2023, series: 'Realme Narzo Series' },
    { name: 'Realme P1 Pro 5G', releaseYear: 2024, series: 'Realme P Series' },
    { name: 'Realme P1 5G', releaseYear: 2024, series: 'Realme P Series' },
    { name: 'Realme C67 5G', releaseYear: 2023, series: 'Realme C Series' },
    { name: 'Realme C65 5G', releaseYear: 2024, series: 'Realme C Series' },
    { name: 'Realme C55', releaseYear: 2023, series: 'Realme C Series' }
  ],

  motorola: [
    { name: 'Motorola Razr 50 Ultra', releaseYear: 2024, series: 'Motorola Razr Series', featured: true },
    { name: 'Motorola Razr 40 Ultra', releaseYear: 2023, series: 'Motorola Razr Series', featured: true },
    { name: 'Motorola Razr 40', releaseYear: 2023, series: 'Motorola Razr Series' },
    { name: 'Motorola Edge 50 Ultra', releaseYear: 2024, series: 'Motorola Edge Series', featured: true },
    { name: 'Motorola Edge 50 Pro', releaseYear: 2024, series: 'Motorola Edge Series', featured: true },
    { name: 'Motorola Edge 50 Fusion', releaseYear: 2024, series: 'Motorola Edge Series', featured: true },
    { name: 'Motorola Edge 50 Neo', releaseYear: 2024, series: 'Motorola Edge Series' },
    { name: 'Motorola Edge 40 Pro', releaseYear: 2023, series: 'Motorola Edge Series' },
    { name: 'Motorola Edge 40', releaseYear: 2023, series: 'Motorola Edge Series' },
    { name: 'Motorola Edge 40 Neo', releaseYear: 2023, series: 'Motorola Edge Series' },
    { name: 'Motorola Edge 30 Ultra', releaseYear: 2022, series: 'Motorola Edge Series' },
    { name: 'Motorola Edge 30 Pro', releaseYear: 2022, series: 'Motorola Edge Series' },
    { name: 'Motorola Edge 30 Fusion', releaseYear: 2022, series: 'Motorola Edge Series' },
    { name: 'Motorola Edge 30', releaseYear: 2022, series: 'Motorola Edge Series' },
    { name: 'Moto G85 5G', releaseYear: 2024, series: 'Moto G Series', featured: true },
    { name: 'Moto G64 5G', releaseYear: 2024, series: 'Moto G Series' },
    { name: 'Moto G54 5G', releaseYear: 2023, series: 'Moto G Series' },
    { name: 'Moto G34 5G', releaseYear: 2024, series: 'Moto G Series' },
    { name: 'Moto G84 5G', releaseYear: 2023, series: 'Moto G Series' },
    { name: 'Moto G73 5G', releaseYear: 2023, series: 'Moto G Series' },
    { name: 'Moto G62 5G', releaseYear: 2022, series: 'Moto G Series' },
    { name: 'Moto G52', releaseYear: 2022, series: 'Moto G Series' }
  ],

  honor: [
    { name: 'Honor Magic 6 Pro', releaseYear: 2024, series: 'Honor Magic Series', featured: true },
    { name: 'Honor Magic 5 Pro', releaseYear: 2023, series: 'Honor Magic Series' },
    { name: 'Honor Magic V2', releaseYear: 2023, series: 'Honor Magic Foldable', featured: true },
    { name: 'Honor 200 Pro', releaseYear: 2024, series: 'Honor Number Series', featured: true },
    { name: 'Honor 200', releaseYear: 2024, series: 'Honor Number Series', featured: true },
    { name: 'Honor 200 Lite', releaseYear: 2024, series: 'Honor Number Series' },
    { name: 'Honor 90 5G', releaseYear: 2023, series: 'Honor Number Series', featured: true },
    { name: 'Honor 70 5G', releaseYear: 2022, series: 'Honor Number Series' },
    { name: 'Honor X9b 5G', releaseYear: 2024, series: 'Honor X Series', featured: true },
    { name: 'Honor X9a 5G', releaseYear: 2023, series: 'Honor X Series' },
    { name: 'Honor X8b', releaseYear: 2024, series: 'Honor X Series' },
    { name: 'Honor X7b', releaseYear: 2024, series: 'Honor X Series' }
  ],

  asus: [
    { name: 'Asus ROG Phone 8 Pro', releaseYear: 2024, series: 'Asus ROG Gaming Series', featured: true },
    { name: 'Asus ROG Phone 8', releaseYear: 2024, series: 'Asus ROG Gaming Series', featured: true },
    { name: 'Asus ROG Phone 7 Ultimate', releaseYear: 2023, series: 'Asus ROG Gaming Series' },
    { name: 'Asus ROG Phone 7', releaseYear: 2023, series: 'Asus ROG Gaming Series', featured: true },
    { name: 'Asus ROG Phone 6 Pro', releaseYear: 2022, series: 'Asus ROG Gaming Series' },
    { name: 'Asus ROG Phone 6', releaseYear: 2022, series: 'Asus ROG Gaming Series' },
    { name: 'Asus ROG Phone 5s Pro', releaseYear: 2021, series: 'Asus ROG Gaming Series' },
    { name: 'Asus ROG Phone 5', releaseYear: 2021, series: 'Asus ROG Gaming Series' },
    { name: 'Asus Zenfone 11 Ultra', releaseYear: 2024, series: 'Asus Zenfone Series', featured: true },
    { name: 'Asus Zenfone 10', releaseYear: 2023, series: 'Asus Zenfone Series', featured: true },
    { name: 'Asus Zenfone 9', releaseYear: 2022, series: 'Asus Zenfone Series' },
    { name: 'Asus 8Z / Zenfone 8', releaseYear: 2021, series: 'Asus Zenfone Series' }
  ],

  tecno: [
    { name: 'Tecno Phantom V Fold 2', releaseYear: 2024, series: 'Tecno Phantom Foldable', featured: true },
    { name: 'Tecno Phantom V Flip 2', releaseYear: 2024, series: 'Tecno Phantom Foldable', featured: true },
    { name: 'Tecno Phantom V Fold', releaseYear: 2023, series: 'Tecno Phantom Foldable' },
    { name: 'Tecno Phantom V Flip 5G', releaseYear: 2023, series: 'Tecno Phantom Foldable' },
    { name: 'Tecno Phantom X2 Pro 5G', releaseYear: 2023, series: 'Tecno Phantom Series' },
    { name: 'Tecno Phantom X2 5G', releaseYear: 2023, series: 'Tecno Phantom Series' },
    { name: 'Tecno Camon 30 Premier 5G', releaseYear: 2024, series: 'Tecno Camon Series', featured: true },
    { name: 'Tecno Camon 30 Pro 5G', releaseYear: 2024, series: 'Tecno Camon Series', featured: true },
    { name: 'Tecno Camon 30 5G', releaseYear: 2024, series: 'Tecno Camon Series' },
    { name: 'Tecno Camon 20 Premier 5G', releaseYear: 2023, series: 'Tecno Camon Series' },
    { name: 'Tecno Camon 20 Pro 5G', releaseYear: 2023, series: 'Tecno Camon Series' },
    { name: 'Tecno Camon 20', releaseYear: 2023, series: 'Tecno Camon Series' },
    { name: 'Tecno Pova 6 Pro 5G', releaseYear: 2024, series: 'Tecno Pova Series', featured: true },
    { name: 'Tecno Pova 5 Pro 5G', releaseYear: 2023, series: 'Tecno Pova Series' },
    { name: 'Tecno Pova 5', releaseYear: 2023, series: 'Tecno Pova Series' },
    { name: 'Tecno Spark 20 Pro+ 5G', releaseYear: 2024, series: 'Tecno Spark Series', featured: true },
    { name: 'Tecno Spark 20 Pro', releaseYear: 2023, series: 'Tecno Spark Series' },
    { name: 'Tecno Spark 20', releaseYear: 2023, series: 'Tecno Spark Series' },
    { name: 'Tecno Spark 10 Pro', releaseYear: 2023, series: 'Tecno Spark Series' }
  ]
};

async function seedAllModels() {
  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB for seeding all brand models...');

  const brands = await Brand.find();
  console.log(`Found ${brands.length} brands in database.`);

  let totalAdded = 0;
  let totalExisting = 0;

  for (const brand of brands) {
    const modelList = ALL_BRAND_MODELS[brand.slug];
    if (!modelList || modelList.length === 0) {
      console.warn(`No models configured for brand: ${brand.name} (${brand.slug})`);
      continue;
    }

    let brandAdded = 0;
    for (let i = 0; i < modelList.length; i++) {
      const item = modelList[i];
      const slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');

      const existing = await DeviceModel.findOne({ brandId: brand._id, slug });
      if (!existing) {
        await DeviceModel.create({
          name: item.name,
          slug,
          brandId: brand._id,
          brandName: brand.name,
          series: item.series || '',
          releaseYear: item.releaseYear || 2024,
          featured: item.featured || false,
          isActive: true,
          order: i
        });
        brandAdded++;
        totalAdded++;
      } else {
        totalExisting++;
      }
    }

    const currentCount = await DeviceModel.countDocuments({ brandId: brand._id });
    console.log(`✓ ${brand.name} (${brand.slug}): ${currentCount} models available (${brandAdded} newly added)`);
  }

  const finalTotal = await DeviceModel.countDocuments();
  console.log(`\nAll models seeded successfully! Total Device Models in Database: ${finalTotal}`);
  await mongoose.disconnect();
}

seedAllModels().catch(err => {
  console.error('Seeding error:', err);
  process.exit(1);
});
