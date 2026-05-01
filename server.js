const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const multer = require("multer");
const fs = require("fs");
const http = require("http");
const { Server } = require("socket.io");

const app = express();

/* ---------------- SERVER (SOCKET.IO) ---------------- */
const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: "*" },
});

/* 🔥 LIVE DASHBOARD EMITTER (ADDED FIX) */
const emitDashboardUpdate = () => {
  io.emit("dashboard_update");
};

/* ---------------- SOCKET EVENTS ---------------- */
io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  socket.on("join_room", (roomId) => {
    socket.join(roomId);
  });

  socket.on("send_message", async (data) => {
    try {
      const newMsg = new Message(data);
      await newMsg.save();

      io.to(data.roomId).emit("receive_message", newMsg);
    } catch (err) {
      console.log("Message save error:", err);
    }
  });

  socket.on("disconnect", () => {
    console.log("User disconnected");
  });
});

/* ---------------- MIDDLEWARE ---------------- */
app.use(cors());
app.use(express.json());

/* ---------------- CREATE UPLOADS FOLDER ---------------- */
const uploadDir = "./uploads";

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}

/* ---------------- MONGODB ---------------- */
mongoose.connect("mongodb://127.0.0.1:27017/prolegal")
  .then(() => console.log("MongoDB Connected"))
  .catch(err => console.log(err));

/* ---------------- STATIC FILES ---------------- */
app.use("/uploads", express.static("uploads"));

/* ===================================================== */
/* ===================== SCHEMAS ======================= */
/* ===================================================== */

const caseSchema = new mongoose.Schema({
  name: String,
  cnic: String,
  phone: String,
  caseType: String,
  description: String,
  document: String,
});

const Case = mongoose.model("Case", caseSchema);

const lawyerSchema = new mongoose.Schema({
  name: String,
  barNumber: String,
  experience: String,
  specialization: [String],
  city: String,
  availability: Boolean,
  consultationMode: String,
  phone: String,
  profileImage: String,

  rating: { type: Number, default: 4.5 },
  reviews: { type: Number, default: 0 },

  status: { type: String, default: "pending" },
});

const Lawyer = mongoose.model("Lawyer", lawyerSchema);

const bookingSchema = new mongoose.Schema({
  lawyerId: String,
  clientName: String,
  date: String,
  time: String,
  createdAt: { type: Date, default: Date.now },
});

const Booking = mongoose.model("Booking", bookingSchema);

const messageSchema = new mongoose.Schema({
  roomId: String,
  senderId: String,
  receiverId: String,
  text: String,
  time: String,
  createdAt: { type: Date, default: Date.now },
});

const Message = mongoose.model("Message", messageSchema);

/* ===================================================== */
/* ===================== MULTER ========================= */
/* ===================================================== */

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) =>
    cb(null, Date.now() + "-" + file.originalname),
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
});

/* ===================================================== */
/* ===================== ROUTES ========================= */
/* ===================================================== */

app.post("/upload", upload.single("file"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }

  res.json({
    filePath: req.file.path,
    fileName: req.file.filename,
  });
});

app.post("/save-case", async (req, res) => {
  try {
    const newCase = new Case(req.body);
    await newCase.save();

    emitDashboardUpdate();

    res.json({ message: "Case saved" });
  } catch {
    res.status(500).json({ error: "Error saving case" });
  }
});

app.get("/cases", async (req, res) => {
  const cases = await Case.find().sort({ _id: -1 });
  res.json(cases);
});

app.post("/save-lawyer", upload.single("profileImage"), async (req, res) => {
  try {
    const newLawyer = new Lawyer({
      name: req.body.name,
      barNumber: req.body.barNumber,
      experience: req.body.experience,
      city: req.body.city,
      specialization: req.body.specialization
        ? [req.body.specialization]
        : [],
      consultationMode: req.body.consultationMode,
      availability:
        req.body.availability === "true" || req.body.availability === true,
      phone: req.body.phone || "",
      profileImage: req.file ? req.file.filename : null,
      status: "pending",
    });

    await newLawyer.save();

    emitDashboardUpdate();

    res.json({ message: "Lawyer saved", lawyer: newLawyer });
  } catch (err) {
    res.status(500).json({ error: "Error saving lawyer" });
  }
});

app.get("/lawyers", async (req, res) => {
  const lawyers = await Lawyer.find({ status: "approved" }).sort({ _id: -1 });
  res.json(lawyers);
});

/* ===================================================== */
/* ✅ FIX ADDED: MESSAGES ROUTE (THIS WAS MISSING) */
/* ===================================================== */

app.get("/messages/:roomId", async (req, res) => {
  try {
    const messages = await Message.find({
      roomId: req.params.roomId,
    }).sort({ createdAt: 1 });

    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: "Failed to load messages" });
  }
});

/* ===================================================== */

app.post("/book", async (req, res) => {
  try {
    const booking = new Booking(req.body);
    await booking.save();

    emitDashboardUpdate();

    res.json({ message: "Booking confirmed" });
  } catch {
    res.status(500).json({ error: "Booking failed" });
  }
});

app.get("/bookings", async (req, res) => {
  const bookings = await Booking.find().sort({ _id: -1 });
  res.json(bookings);
});

app.post("/rate-lawyer", async (req, res) => {
  try {
    const { id, rating } = req.body;

    const lawyer = await Lawyer.findById(id);

    const newRating =
      (lawyer.rating * lawyer.reviews + rating) /
      (lawyer.reviews + 1);

    lawyer.rating = newRating;
    lawyer.reviews += 1;

    await lawyer.save();

    emitDashboardUpdate();

    res.json({ message: "Rating updated" });
  } catch {
    res.status(500).json({ error: "Rating failed" });
  }
});

/* ===================================================== */

app.get("/admin/dashboard", async (req, res) => {
  try {
    const clients = await Case.countDocuments();
    const lawyers = await Lawyer.countDocuments({ status: "approved" });
    const pending = await Lawyer.countDocuments({ status: "pending" });

    const bookings = await Booking.find();

    const completed = bookings.filter(b => b.completed).length;

    const successRate =
      bookings.length === 0
        ? 0
        : Math.round((completed / bookings.length) * 100);

    const matches = bookings.length;

    const pendingLawyers = await Lawyer.find({ status: "pending" });

    res.json({
      stats: {
        clients,
        lawyers,
        pending,
        matches,
        successRate,
      },
      pendingLawyers,
    });

  } catch {
    res.status(500).json({ error: "Dashboard error" });
  }
});

app.put("/admin/approve-lawyer/:id", async (req, res) => {
  await Lawyer.findByIdAndUpdate(req.params.id, {
    status: "approved",
  });

  emitDashboardUpdate();

  res.json({ message: "Approved" });
});

app.delete("/admin/reject-lawyer/:id", async (req, res) => {
  await Lawyer.findByIdAndDelete(req.params.id);

  emitDashboardUpdate();

  res.json({ message: "Rejected" });
});

/* ===================================================== */

server.listen(5000, "0.0.0.0", () => {
  console.log("Server running on http://192.168.0.116:5000");
});