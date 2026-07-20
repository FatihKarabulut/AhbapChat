import express from 'express';

import cookieParser from "cookie-parser"
import dotenv from 'dotenv'
dotenv.config()
import cors from 'cors'

import {run} from "./endPoint.js"


process.on("uncaughtException", (err) => {
    console.error("uncaughtExceptio" +
        "n:", err)
})
process.on("unhandledRejection", (err) => {
    console.error("unhandledRejection:", err)
})

const app = express();
app.set("trust proxy", 1)

app.use(cors({
    origin: [
        "https://arkobit.com",
        "http://localhost:2525",
        "http://127.0.0.1:2525"
    ],
    credentials: true
}));
app.use(express.json());
app.use(cookieParser())




await run(app,2525)
