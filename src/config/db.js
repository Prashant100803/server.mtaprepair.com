import mongoose from 'mongoose';

export const isDBReady = () => mongoose.connection.readyState === 1;

export const connectDB = async (uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap') => {
  try {
    const conn = await mongoose.connect(uri);
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    return conn;
  } catch (error) {
    console.error(`Error connecting to MongoDB: ${error.message}`);
    process.exit(1);
  }
};
