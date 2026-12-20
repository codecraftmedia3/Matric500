'use strict';

let io = null;

function attach(instance) {
  io = instance;
}

function toUser(userId, event, payload) {
  if (io) io.to(`user:${userId}`).emit(event, payload);
}

function toConversation(convId, event, payload) {
  if (io) io.to(`conv:${convId}`).emit(event, payload);
}

function kick(userId) {
  if (io) io.in(`user:${userId}`).disconnectSockets(true);
}

function leaveUserConversation(userId, convId) {
  if (io) io.in(`user:${userId}`).socketsLeave(`conv:${convId}`);
}

module.exports = { attach, toUser, toConversation, kick, leaveUserConversation };
