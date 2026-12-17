import prisma from "@/lib/prisma";
import { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

const moduloSchema = z.object({
  titulo: z.string().trim().min(1, "Indique o título do módulo."),
  descricao: z.string().trim().optional().nullable(),
});

const atualizarModuloSchema = moduloSchema.partial().extend({
  // Troca de lugar com o módulo vizinho.
  mover: z.enum(["CIMA", "BAIXO"]).optional(),
});

const moverAulaSchema = z.object({
  // null tira a aula do módulo.
  moduloId: z.string().uuid().nullable(),
});

function erroValidacao(res: FastifyReply, error: z.ZodError) {
  return res.status(400).send({
    error: "Validation Error",
    message: error.issues[0]?.message ?? "Dados inválidos.",
    issues: error.format(),
  });
}

export const createModulo = async (
  req: FastifyRequest<{ Params: { cursoId: string } }>,
  res: FastifyReply
) => {
  try {
    const { cursoId } = req.params;
    const body = moduloSchema.parse(req.body);

    const curso = await prisma.curso.findUnique({ where: { id: cursoId }, select: { id: true } });
    if (!curso) return res.status(404).send({ error: "Not Found", message: "Curso não encontrado." });

    const ultimo = await prisma.modulo.aggregate({ where: { cursoId }, _max: { ordem: true } });

    const modulo = await prisma.modulo.create({
      data: {
        cursoId,
        titulo: body.titulo,
        descricao: body.descricao || null,
        ordem: (ultimo._max.ordem ?? 0) + 1,
      },
    });

    return res.status(201).send(modulo);
  } catch (error) {
    if (error instanceof z.ZodError) return erroValidacao(res, error);
    req.log.error(error);
    return res.status(500).send({ error: "Internal Server Error", message: "Erro ao criar módulo." });
  }
};

export const updateModulo = async (
  req: FastifyRequest<{ Params: { cursoId: string; moduloId: string } }>,
  res: FastifyReply
) => {
  try {
    const { cursoId, moduloId } = req.params;
    const body = atualizarModuloSchema.parse(req.body);

    const modulo = await prisma.modulo.findFirst({ where: { id: moduloId, cursoId } });
    if (!modulo) return res.status(404).send({ error: "Not Found", message: "Módulo não encontrado." });

    if (body.mover) {
      const vizinho = await prisma.modulo.findFirst({
        where: {
          cursoId,
          ordem: body.mover === "CIMA" ? { lt: modulo.ordem } : { gt: modulo.ordem },
        },
        orderBy: { ordem: body.mover === "CIMA" ? "desc" : "asc" },
      });
      if (vizinho) {
        await prisma.$transaction([
          prisma.modulo.update({ where: { id: modulo.id }, data: { ordem: vizinho.ordem } }),
          prisma.modulo.update({ where: { id: vizinho.id }, data: { ordem: modulo.ordem } }),
        ]);
      }
    }

    const atualizado = await prisma.modulo.update({
      where: { id: moduloId },
      data: {
        ...(body.titulo !== undefined && { titulo: body.titulo }),
        ...(body.descricao !== undefined && { descricao: body.descricao || null }),
      },
    });

    return res.send(atualizado);
  } catch (error) {
    if (error instanceof z.ZodError) return erroValidacao(res, error);
    req.log.error(error);
    return res.status(500).send({ error: "Internal Server Error", message: "Erro ao atualizar módulo." });
  }
};

/** Apagar um módulo não apaga as aulas: ficam sem módulo. */
export const deleteModulo = async (
  req: FastifyRequest<{ Params: { cursoId: string; moduloId: string } }>,
  res: FastifyReply
) => {
  try {
    const { cursoId, moduloId } = req.params;

    const modulo = await prisma.modulo.findFirst({ where: { id: moduloId, cursoId }, select: { id: true } });
    if (!modulo) return res.status(404).send({ error: "Not Found", message: "Módulo não encontrado." });

    await prisma.$transaction([
      prisma.aula.updateMany({ where: { moduloId }, data: { moduloId: null } }),
      prisma.modulo.delete({ where: { id: moduloId } }),
    ]);

    return res.send({ message: "Módulo removido. As aulas continuam no curso, sem módulo." });
  } catch (error) {
    req.log.error(error);
    return res.status(500).send({ error: "Internal Server Error", message: "Erro ao remover módulo." });
  }
};

export const moverAulaModulo = async (
  req: FastifyRequest<{ Params: { cursoId: string; aulaId: string } }>,
  res: FastifyReply
) => {
  try {
    const { cursoId, aulaId } = req.params;
    const { moduloId } = moverAulaSchema.parse(req.body);

    const aula = await prisma.aula.findFirst({ where: { id: aulaId, cursoId }, select: { id: true } });
    if (!aula) return res.status(404).send({ error: "Not Found", message: "Aula não encontrada." });

    if (moduloId) {
      const modulo = await prisma.modulo.findFirst({ where: { id: moduloId, cursoId }, select: { id: true } });
      if (!modulo) return res.status(400).send({ error: "Bad Request", message: "O módulo não pertence a este curso." });
    }

    // A aula passa para o fim do módulo de destino.
    const ultima = await prisma.aula.aggregate({ where: { cursoId }, _max: { ordem: true } });

    await prisma.aula.update({
      where: { id: aulaId },
      data: { moduloId, ordem: (ultima._max.ordem ?? 0) + 1 },
    });

    return res.send({ message: "Aula movida." });
  } catch (error) {
    if (error instanceof z.ZodError) return erroValidacao(res, error);
    req.log.error(error);
    return res.status(500).send({ error: "Internal Server Error", message: "Erro ao mover aula." });
  }
};
