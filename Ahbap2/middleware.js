import jwt from 'jsonwebtoken'


export const auth = async (req, res,next) => {

    try {

        const token = req.cookies[process.env.COOKIE_ACCESS_NAME];

        if (!token) {
            return res.status(401).json({msg:"no token"})
        }

        const data = jwt.verify(token, process.env.JWT_ACCESS_SECRET)
        req.user = data
        next()

    }
    catch (error) {
        console.log(error);
        return res.status(401).send({msg:"invalid token"})
    }

}