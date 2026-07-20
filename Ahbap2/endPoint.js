import http from 'http';
import {Server} from 'socket.io';
import jwt from 'jsonwebtoken';
import {auth} from './middleware.js';
import event, {broadcast_room_callback} from "./event.js";


const rooms = {}
const data = new Set()
const ipData = new Set()


const _getAccessToken = async (userData) => {

    return jwt.sign(userData,process.env.JWT_ACCESS_SECRET,{expiresIn: `${process.env.JWT_ACCESS_EXPIRESIN}`});
}

const _getRefreshToken = async (userData) => {

    return jwt.sign(userData,process.env.JWT_REFRESS_SECRET,{expiresIn: `${process.env.JWT_REFRESH_EXPIRESIN}`})
}
const loginCallback = async (req, res,io) => {
    try {
        const {username} = req.body;
        const ip = req.ip



        if (data.has(username) ) {
            console.log(`bu data kullanılmıştır ${JSON.stringify(data[username])}`);
            return res.status(400).json({msg:"bu kullanıcı ismi var yenisini belirleyin",username:false})
        }
        if (ipData.has(ip) ) {
            console.log(`bu ip ile giriş yapılmıştır ${ip}`);
            return res.status(400).json({msg:"aynı internetten zatten bağlısınız",ip:false})
        }
        ipData.add(ip)
        data.add(username)
        const production = process.env.NODE_ENV === "production"
        const access_token = await _getAccessToken({username:username,ip:ip})
        const refresh_token = await _getRefreshToken({username:username,ip:ip})

        res.cookie(process.env.COOKIE_ACCESS_NAME,access_token,{
            httpOnly:true,
            secure: production,
            sameSite:"lax",
            maxAge: 15 * 60 * 1000
        })

        res.cookie(process.env.COOKIE_REFRESH_NAME,refresh_token,{
            httpOnly:true,
            secure: production,
            sameSite:"lax",
            maxAge: 30 * 24 * 60 * 60 * 1000
        })



        console.log(`yeni kullanıcı bağlandı username: ${username}  ip: ${ip}`)

        return res.json({msg:"success", token : access_token})

    }
    catch(err) {
        console.log(err);
        return res.status(500).json({error: err.message});
    }
}
const refreshTokenCallback = async (req, res) => {

    try {


    const token = req.cookies[process.env.COOKIE_REFRESH_NAME]


    if (!token) {
        console.log(`refresh token yok ${req.cookies[process.env.COOKIE_REFRESH_NAME]}`);
        return res.status(401).json({msg:"no refresh token "})
    }
    const data = jwt.verify(token,process.env.JWT_REFRESS_SECRET)
    const access_token = await _getAccessToken({username:data.username,ip:data.ip})

    res.cookie(process.env.COOKIE_ACCESS_NAME,access_token,{
        httpOnly:true,
        secure: process.env.NODE_ENV === "production",
        sameSite:"lax",
        maxAge: 15 * 60 * 1000
    })

    return res.json({msg:"success", token : access_token})
    }
    catch(err) {
        console.log(err);
        return res.status(403).json({msg: "invalid refresh token"});
    }

}
const logoutCallback = async (req, res) => {

    try {
        console.log(`logout username:${req.user.username}   ip: ${req.ip}`)

        res.clearCookie(process.env.COOKIE_REFRESH_NAME)
        res.clearCookie(process.env.COOKIE_ACCESS_NAME)
        ipData.delete(req.ip)
        data.delete(req.user.username)
        console.log(data)
        console.log(ipData)
        return res.json({msg:"success"})
    }
    catch (err) {
        console.log(err.message);
        return res.status(500).json({error: err.message});

    }

}
const createEndPoint = async (app,io) => {

    app.post("/login",async (req,res) => await loginCallback(req,res,io));
    app.get("/logout",auth,async (req,res) => await logoutCallback(req,res))
    app.get("/refreshToken",async (req,res) => await refreshTokenCallback(req,res))
    app.use((req,res) => res.status(404).sendFile("404.html", { root: "public" }))
}


const createServer = (io) => {

        io.use((socket,next) => {

            try {
                const token = socket.handshake.auth?.token;

               if (!token) {
                   return next(new Error('No token provided'));
               }
                const user = jwt.verify(token,process.env.JWT_ACCESS_SECRET)

                socket.user = user

                next()
            }
            catch (error) {
                console.log(error.message)
                next(new Error("Invalid token"))
            }

        })

    io.on("connection", (socket) => {
        socket.currentRooms = new Set();

        // Bir event handler içinde beklenmedik bir hata oluşursa (örn. hatalı payload,
        // typo, null referans) tüm Node process'inin çökmesini engelliyoruz.
        // Böylece tek bir kullanıcının tetiklediği bug, sunucudaki herkesi etkilemiyor.
        const safeOn = (eventName, handler) => {
            socket.on(eventName, (...args) => {
                try {
                    handler(...args)
                } catch (err) {
                    console.error(`[socket:${eventName}] hata:`, err)
                    socket.emit("error", "beklenmedik bir hata oluştu")
                }
            })
        }

        broadcast_room_callback(io,rooms)

        safeOn("room_list",() => {
            event.broadcast_room_callback(io,rooms)
        })

        safeOn("globalMSG", (msg) => {
            const text = (msg || "").toString().trim();
            if (!text) return;
            socket.broadcast.emit("globalMSG", {
                username: socket.user.username,
                msg: text,
                time: new Date().toISOString()
            });
        })

     safeOn("create_join", (room_name,pass) => {
         event.create_join_callback(socket,room_name,pass,rooms,io)
         event.broadcast_room_callback(io,rooms)
     })

     safeOn("room_msg",(room_name,msg) => {
         event.room_send_msg_callback(socket,room_name,msg)
     })

      safeOn("join_room", (room_name,pass) => {

          event.joined_room_callback(socket,room_name,pass,rooms,io)
      })

        safeOn("disconnect_room",(room_name) => {
            socket.leave(room_name)

            // Kullanıcı odadan ayrılırken sesli görüşmedeyse ordan da çıkar.
            socket.leave("voice:" + room_name)
            socket.to("voice:" + room_name).emit("voice_user_left", socket.id)

            const room = rooms[room_name]
            if (!room) {
                event.broadcastVoiceState(io, room_name)
                return
            }

            room.users.delete(socket.user.username)
            socket.currentRooms.delete(room_name)

            if (room.users.size > 0) {
                // Sadece güncel listeyi değil, KİMİN ayrıldığını da gönderiyoruz ki
                // odadaki diğer kullanıcılar "X odadan ayrıldı" mesajını görebilsin.
                io.to(room_name).emit("room_users_update", {
                    room: room_name,
                    users: Array.from(room.users),
                    leftUsername: socket.user.username
                })
            }
            else {
                delete rooms[room_name]
            }


            event.broadcast_room_callback(io,rooms)
            event.broadcastVoiceState(io, room_name)
            console.log(`kullanıcı ${room_name} odasından ayrıldı`)

        })
        safeOn("disconnect",() => {


            ipData.delete(socket.user.ip)
            data.delete(socket.user.username)
            for (const room of socket.currentRooms) {

                rooms[room]?.users?.delete(socket.user.username)
                socket.leave(room)
                socket.leave("voice:" + room)

                if (rooms[room]?.users?.size === 0){
                    delete rooms[room]
                }
                else {
                    io.to(room).emit("room_users_update", {
                        room: room,
                        users: Array.from(rooms[room].users),
                        leftUsername: socket.user.username
                    })
                }

                event.broadcastVoiceState(io, room)

            }

            socket.broadcast.emit("user_disconnected",socket.user.username)
            event.broadcast_room_callback(io,rooms)
            socket.currentRooms.clear()
            console.log(`kullanıcı çıkış yaptı ${socket.user.username}`)


        })

        /// call

        safeOn("voice_call_start",(roomName) => {

            if (!socket.currentRooms.has(roomName)) {
                return socket.emit("error","bu odada değilsin")
            }

            socket.to(roomName).emit("voice_incoming_call",{
                fromSocketID:socket.id,
                fromUserName:socket.user.username,
                room:roomName
            })

        })

        safeOn("voice_join", (roomName) => {

            if (!socket.currentRooms.has(roomName)) {
                return socket.emit("error","bu odada değilsin")
            }

            const voiceRoom = "voice:" + roomName
            const existig = io.sockets.adapter.rooms.get(voiceRoom)
            // Mevcut katılımcıları sadece socket id değil, kullanıcı adlarıyla birlikte gönderiyoruz
            // ki frontend arayüzde kimlerin arama içinde olduğunu gösterebilsin.
            const participant = existig ? Array.from(existig).map((id) => {
                const s = io.sockets.sockets.get(id)
                return { socketId: id, username: s?.user?.username || "bilinmiyor" }
            }) : []

            socket.join(voiceRoom)

            socket.emit("voice_participants", participant)

            socket.to(voiceRoom).emit("voice_user_joined", {
                fromSocketID:socket.id,
                username: socket.user.username,
            })

            event.broadcastVoiceState(io, roomName)

        })

        safeOn("voice_leave", (roomName) => {

            const voiceRoom = "voice:" + roomName
            socket.leave(voiceRoom)
            socket.to(voiceRoom).emit("voice_user_left",socket.id)
            event.broadcastVoiceState(io, roomName)

        })
        safeOn("voice_offer",(toSocketID, roomName,offer)  => {

            if (!socket.currentRooms.has(roomName)) {
                return socket.emit("error","bu odada değilsin")
            }
            io.to(toSocketID).emit("voice_offer",{
                fromSocketId:socket.id,
               offer
            })
        })

        safeOn("voice_answer", (toSocketID, answer) => {

            io.to(toSocketID).emit("voice_answer",{
                fromSocketId:socket.id,
                answer
            })

        })

        safeOn("ice_candidate",(toSocketID, candidate) => {

            io.to(toSocketID).emit("ice_candidate",{
                fromSocketId:socket.id,
                candidate
            })
        })


    })



}
export const run = async (app,port) => {
    const server = http.createServer(app)
    // Varsayılan ayarlarla (pingInterval 25sn + pingTimeout 20sn) ölü bir bağlantının
    // "disconnect" olarak algılanması ~45 saniye sürebiliyor. Bu süre boyunca sekmesini
    // kapatmış/uygulamadan çıkmış bir kullanıcı hâlâ "odadaymış" gibi görünüp aranabiliyordu.
    // Bu süreyi kısaltarak kopan bağlantıları çok daha hızlı temizliyoruz.
    const io = new Server(server, {
        pingInterval: 10000,
        pingTimeout: 8000
    });



    createServer(io);
    await createEndPoint(app,io)
    server.listen(port, () => console.log(`Listening on port ${port}`));

}
