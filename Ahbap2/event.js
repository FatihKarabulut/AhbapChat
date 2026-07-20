
// Bir kullanıcı yeni bir oda açtığında ya da başka bir odaya katıldığında, ONUN
// hâlâ üyesi olduğu ESKİ odalardan (varsa) sunucu tarafında da gerçekten çıkarıyoruz.
// Bu tek noktadan yapılan bir güvenlik ağı: frontend hangi akıştan (yeni oda açma,
// mevcut odaya tıklama, global'e dönme...) gelirse gelsin, kullanıcı aynı anda sadece
// TEK bir odanın üyesi olur. Aksi halde "ayrıldığı" odalar onu hâlâ üye sayıp, o
// odalarda başlatılan sesli aramalarda hâlâ çağrılmasına ve üye sayısının diğer
// kullanıcılarda güncellenmemesine sebep oluyordu.
const leaveAllCurrentRooms = (socket, rooms, io, exceptRoom) => {
    for (const roomName of Array.from(socket.currentRooms)) {
        if (roomName === exceptRoom) continue

        socket.leave(roomName)
        socket.leave("voice:" + roomName)
        socket.to("voice:" + roomName).emit("voice_user_left", socket.id)

        const room = rooms[roomName]
        socket.currentRooms.delete(roomName)
        if (!room) continue

        room.users.delete(socket.user.username)

        if (room.users.size > 0) {
            io.to(roomName).emit("room_users_update", {
                room: roomName,
                users: Array.from(room.users),
                leftUsername: socket.user.username
            })
        } else {
            delete rooms[roomName]
        }

        broadcastVoiceState(io, roomName)
    }
}

export const create_join_callback = (socket,room_name,pass,rooms,io) => {

    const name = (room_name || "").trim()

    if (name === "") {
        socket.emit("error","oda ismi girilmedi")
        return
    }
    if (rooms[name]) {
        console.log(`create_join_callback ${room_name} zatten mevcut`)
        return  socket.emit("error",`${room_name} ismi zatten mevcut farklı oda ismi giriniz`)


    }

    leaveAllCurrentRooms(socket, rooms, io, name)

    rooms[name] = {
        password: pass,
        users: new Set()
    }

    socket.join(name);
    rooms[name].users.add(socket.user.username)
    socket.currentRooms.add(name)
    console.log(`oda oluşturuldu ${name}`)

    // "join_room" akışıyla tutarlı olması için (görünüm geçişi, activeCallCount vb.
    // hepsi bu event'e bağlı) oda oluşturan kişiye de aynı event'i gönderiyoruz.
    socket.emit("joined_room", {
        room: name,
        hasPassword: !!pass,
        activeCallCount: 0
    })

}

export const joined_room_callback = (socket,room_name,pass,rooms,io) => {

    const name = (room_name || "").trim()
    const room = rooms[name]
    if (!room){
        return socket.emit("error","oda bulunamadı")
    }

    if (room.password && room.password !== pass) {
        return socket.emit("error",`${room_name} oda şifresi yanlış`)
    }

    leaveAllCurrentRooms(socket, rooms, io, name)

    socket.join(name);
    rooms[name].users.add(socket.user.username)
    socket.currentRooms.add(name)

    // NOT: sesli görüşme odasına (voice:<name>) burada OTOMATİK katılmıyoruz.
    // Sadece metin odasına girmek herkesi "aramadaymış gibi" gösteriyordu
    // (activeCallCount her zaman oda üye sayısına eşit çıkıyordu). Sesli
    // görüşmeye katılım artık sadece kullanıcı "voice_join" tetiklediğinde olur.
    const voiceRoom = "voice:" + name
    const voiceParticipants = io.sockets.adapter.rooms.get(voiceRoom)

    socket.emit("joined_room", {
        room: name,
        hasPassword: !!room.password,
        activeCallCount: voiceParticipants ? voiceParticipants.size : 0
    })

    // Odaya katılma sadece katılan kişiye bildirilip diğerlerine YAYINLANMIYORDU;
    // bu yüzden odadaki üye sayısı diğer kullanıcıların ekranında anlık güncellenmiyordu.
    broadcast_room_callback(io, rooms)

}
export const broadcast_room_callback = (io,rooms) => {
    const roomList = Object.entries(rooms).map(([name, r]) => ({
        name,
        hasPassword: !!r.password,
        userCount: r.users.size
    }))
    io.emit("room_list", roomList)
}
export const room_send_msg_callback = (socket,roomName,msg) => {
    if (!socket.currentRooms.has(roomName)) {
        return socket.emit("error", "bu odada değilsin")
    }
    const text = (msg || "").toString().trim();
    if (!text) return;

    socket.to(roomName).emit("room_msg", {
        room: roomName,
        username: socket.user.username,
        msg: text,
        time: new Date().toISOString()
    })
}


/// voice

// Bir odadaki sesli görüşmenin güncel durumunu (kaç kişi, aktif mi) o metin
// odasındaki HERKESE (arama içinde olmasa da) bildirir. Böylece kullanıcılar
// arama sırasında odaya girip çıksa bile herkes güncel durumu görebilir.
export const broadcastVoiceState = (io, roomName) => {
    const voiceRoom = "voice:" + roomName
    const set = io.sockets.adapter.rooms.get(voiceRoom)
    const count = set ? set.size : 0
    io.to(roomName).emit("voice_call_state", { room: roomName, count, active: count > 0 })
}

export default {create_join_callback,room_send_msg_callback,joined_room_callback,broadcast_room_callback,broadcastVoiceState};