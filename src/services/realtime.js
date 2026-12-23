// Holds the Socket.IO server so services can push real-time events without importing index.js
let ioInstance = null;

export const setIo = (io) => { ioInstance = io; };

export const emitToCustomer = (customerId, event, payload) => {
  if (ioInstance && customerId) ioInstance.to(`customer:${customerId}`).emit(event, payload);
};

export const emitToAdmins = (event, payload) => {
  if (ioInstance) ioInstance.to('admin:radar').emit(event, payload);
};
