import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ChannelsService } from './services/channels.service';
import { Channel } from './entities';
import { CreateChannelDto, GetChannelsQueryDto, UpdateChannelTypeDto } from './dto';
import { Paginated } from 'src/common/response/paginated.type';
import { JwtAuthGuard } from '../auth/guards';

@Controller('channels')
export class ChannelsController {
  constructor(private readonly channelsService: ChannelsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  createChannel(@Body() data: CreateChannelDto): Promise<Channel> {
    return this.channelsService.createChannel(data);
  }

  // Только админке: в ответе invite-ссылки приватных каналов.
  @Get()
  @UseGuards(JwtAuthGuard)
  getAllChannels(
    @Query() query: GetChannelsQueryDto,
  ): Promise<Paginated<Channel>> {
    return this.channelsService.getAllChannels(query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  getChannelById(@Param('id', ParseIntPipe) id: number): Promise<Channel> {
    return this.channelsService.getChannelById(id);
  }

  // Сменить тип (казино / остальное): нужно для каналов, добавленных ботом автоматически
  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  updateChannelType(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateChannelTypeDto,
  ): Promise<Channel> {
    return this.channelsService.updateType(id, dto.type);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  removeChannel(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.channelsService.deleteChannelById(id);
  }
}
